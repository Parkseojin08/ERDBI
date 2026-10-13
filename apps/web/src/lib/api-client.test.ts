import { describe, expect, test, vi } from "vitest";
import { ApiError, ApiUnreachableError, createApiClient, type FetchLike } from "./api-client.ts";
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

const me = { address: "0x90f79bf6eb2c4f870365e785982e1f101e93b906" };

describe("요청과 오류", () => {
  test("같은 출처로 JSON 본문을 보내고 응답을 돌려준다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, { address: me.address, registered: true }),
    );
    const client = createApiClient({ fetch });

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
    const client = createApiClient({ fetch });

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
    const client = createApiClient({ fetch });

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
    });
    await expect(down.me()).rejects.toBeInstanceOf(ApiUnreachableError);

    const proxyError = createApiClient({
      fetch: async () => new Response("", { status: 500 }),
    });
    await expect(proxyError.me()).rejects.toBeInstanceOf(ApiUnreachableError);
  });

  test("성공 응답이 명세의 형식과 다르면 ApiUnreachableError다", async () => {
    const client = createApiClient({
      fetch: async () => json(200, { address: me.address }),
    });
    await expect(client.me()).rejects.toBeInstanceOf(ApiUnreachableError);
  });
});
