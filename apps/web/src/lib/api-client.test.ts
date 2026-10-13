import { describe, expect, test, vi } from "vitest";
import {
  ApiError,
  ApiUnreachableError,
  createApiClient,
  createInTabLock,
  type FetchLike,
  type LockRunner,
  REFRESH_LOCK_NAME,
} from "./api-client.ts";
import type { ErrorCode } from "./api-schema.ts";

function json(status: number, body: unknown, contentType = "application/json"): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": contentType },
  });
}

function problem(status: number, code: ErrorCode, extra: object = {}): Response {
  return json(
    status,
    {
      type: `urn:erbdi:problem:${code}`,
      title: code,
      status,
      instance: "/api/x",
      code,
      ...extra,
    },
    "application/problem+json",
  );
}

/** 실패해야 하는 호출의 ApiError를 돌려준다. */
async function apiFailure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("실패해야 하는 호출이 성공했다");
}

const noLock: LockRunner = (_name, task) => task();

const me = {
  address: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  registered: false,
  isAdmin: false,
  user: null,
};

/**
 * 쿠키를 흉내 낸 서버. access가 유효하면 GET /api/me가 200, 아니면 unauthenticated다.
 * refresh가 유효하면 갱신이 access를 되살린다.
 */
function createServer(initial: { access: boolean; refresh: boolean }) {
  const state = { ...initial, refreshCalls: 0, calls: [] as string[] };
  const fetch: FetchLike = async (path, init) => {
    const key = `${init.method} ${path}`;
    state.calls.push(key);
    // 응답이 한 틱 늦게 오게 해 요청이 겹치는 상황을 만든다.
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (key === "POST /api/auth/refresh") {
      state.refreshCalls += 1;
      if (!state.refresh) return problem(401, "refresh-token-invalid");
      state.access = true;
      return new Response(null, { status: 204 });
    }
    if (key === "GET /api/me") {
      return state.access ? json(200, me) : problem(401, "unauthenticated");
    }
    throw new Error(`예상하지 못한 요청: ${key}`);
  };
  return { state, fetch };
}

describe("요청과 오류", () => {
  test("같은 출처로 JSON 본문을 보내고 응답을 돌려준다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, { address: me.address, registered: true }),
    );
    const client = createApiClient({ fetch, lock: createInTabLock() });

    const result = await client.login({ message: "m", signature: "0x1" });

    expect(result).toEqual({ address: me.address, registered: true });
    expect(fetch).toHaveBeenCalledWith("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ message: "m", signature: "0x1" }),
    });
  });

  test("본문 없는 요청은 Content-Type 없이 보내고, 본문 없는 204는 값 없이 끝난다", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 204 }));
    const client = createApiClient({ fetch, lock: createInTabLock() });

    await expect(client.logout()).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  });

  test("problem details는 code·status·errors를 가진 ApiError가 된다", async () => {
    const errors = [{ field: "name", message: "빈 값은 쓸 수 없다" }];
    const fetch: FetchLike = async () => problem(400, "validation-failed", { errors });
    const client = createApiClient({ fetch, lock: createInTabLock() });

    const error = await apiFailure(client.signup({ name: "", department: "a", contact: "b" }));

    expect(error.code).toBe("validation-failed");
    expect(error.status).toBe(400);
    expect(error.problem.errors).toEqual(errors);
  });

  test("연결 실패와 problem이 아닌 오류 응답은 ApiUnreachableError다", async () => {
    const down = createApiClient({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
      lock: createInTabLock(),
    });
    await expect(down.me()).rejects.toBeInstanceOf(ApiUnreachableError);

    const proxyError = createApiClient({
      fetch: async () => new Response("", { status: 500 }),
      lock: createInTabLock(),
    });
    await expect(proxyError.me()).rejects.toBeInstanceOf(ApiUnreachableError);
  });

  test("성공 응답이 명세의 형식과 다르면 ApiUnreachableError다", async () => {
    const client = createApiClient({
      fetch: async () => json(200, { address: me.address }),
      lock: createInTabLock(),
    });
    await expect(client.me()).rejects.toBeInstanceOf(ApiUnreachableError);
  });
});

describe("토큰 갱신", () => {
  test("unauthenticated면 락 안에서 원 요청 → refresh → 원 요청 순서로 보낸다", async () => {
    const server = createServer({ access: false, refresh: true });
    const lockNames: string[] = [];
    const inner = createInTabLock();
    const lock: LockRunner = (name, task) => {
      lockNames.push(name);
      return inner(name, task);
    };
    const client = createApiClient({ fetch: server.fetch, lock });

    await expect(client.me()).resolves.toEqual(me);

    expect(server.state.calls).toEqual([
      "GET /api/me",
      "GET /api/me",
      "POST /api/auth/refresh",
      "GET /api/me",
    ]);
    expect(lockNames).toEqual([REFRESH_LOCK_NAME]);
  });

  test("로그인 실패(401이지만 code가 다름)는 갱신하지 않는다", async () => {
    for (const code of ["nonce-invalid", "signature-invalid"] as const) {
      const fetch = vi.fn<FetchLike>(async () => problem(401, code));
      let lockCalls = 0;
      const lock: LockRunner = (_name, task) => {
        lockCalls += 1;
        return task();
      };
      const onSessionExpired = vi.fn();
      const client = createApiClient({ fetch, lock, onSessionExpired });

      const error = await apiFailure(client.login({ message: "m", signature: "0x1" }));

      expect(error.code).toBe(code);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(lockCalls).toBe(0);
      expect(onSessionExpired).not.toHaveBeenCalled();
    }
  });

  test("동시에 보낸 요청 5개가 모두 unauthenticated여도 refresh는 1번이다", async () => {
    const server = createServer({ access: false, refresh: true });
    const client = createApiClient({ fetch: server.fetch, lock: createInTabLock() });

    const results = await Promise.all(Array.from({ length: 5 }, () => client.me()));

    expect(results).toEqual([me, me, me, me, me]);
    expect(server.state.refreshCalls).toBe(1);
  });

  test("두 탭(클라이언트 2개)이 같은 락을 쓰면 refresh는 1번이고 둘 다 성공한다", async () => {
    // 같은 브라우저의 탭은 쿠키(서버 상태)와 Web Locks를 함께 쓴다.
    const server = createServer({ access: false, refresh: true });
    const sharedLock = createInTabLock();
    const tabA = createApiClient({ fetch: server.fetch, lock: sharedLock });
    const tabB = createApiClient({ fetch: server.fetch, lock: sharedLock });

    await expect(Promise.all([tabA.me(), tabB.me()])).resolves.toEqual([me, me]);
    expect(server.state.refreshCalls).toBe(1);
  });

  test("락이 없으면 두 탭이 refresh를 2번 보낸다(락이 필요한 이유)", async () => {
    const server = createServer({ access: false, refresh: true });
    const tabA = createApiClient({ fetch: server.fetch, lock: noLock });
    const tabB = createApiClient({ fetch: server.fetch, lock: noLock });

    await Promise.all([tabA.me(), tabB.me()]);
    expect(server.state.refreshCalls).toBe(2);
  });

  test("refresh가 refresh-token-invalid면 로그인 풀림을 알리고 그 오류를 던진다", async () => {
    const server = createServer({ access: false, refresh: false });
    const onSessionExpired = vi.fn();
    const client = createApiClient({
      fetch: server.fetch,
      lock: createInTabLock(),
      onSessionExpired,
    });

    const error = await apiFailure(client.me());

    expect(error.code).toBe("refresh-token-invalid");
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(server.state.calls.at(-1)).toBe("POST /api/auth/refresh");
  });

  test("setSessionExpiredHandler로 나중에 연결한 함수도 불린다", async () => {
    const server = createServer({ access: false, refresh: false });
    const client = createApiClient({ fetch: server.fetch, lock: createInTabLock() });
    const handler = vi.fn();
    client.setSessionExpiredHandler(handler);

    await apiFailure(client.me());
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("락 안에서 실패해도 다음 요청은 락을 얻는다", async () => {
    const server = createServer({ access: false, refresh: false });
    const client = createApiClient({ fetch: server.fetch, lock: createInTabLock() });

    await apiFailure(client.me());
    server.state.refresh = true;
    await expect(client.me()).resolves.toEqual(me);
  });
});
