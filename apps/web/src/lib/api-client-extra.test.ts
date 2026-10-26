import { describe, expect, test, vi } from "vitest";
import {
  ApiError,
  buildEquipmentForm,
  createApiClient,
  createInTabLock,
  type FetchLike,
} from "./api-client.ts";

// 프로필·탈퇴·분류·사용자 목록과 탈퇴 계정 처리.

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function problem(status: number, code: string, instance = "/api/me"): Response {
  return new Response(
    JSON.stringify({ type: `urn:erbdi:problem:${code}`, title: code, status, instance, code }),
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

function call(fetch: ReturnType<typeof vi.fn<FetchLike>>, index = 0) {
  const [path, init] = fetch.mock.calls[index] ?? [];
  return { path, method: init?.method, body: init?.body };
}

describe("내 정보·탈퇴", () => {
  test("내 정보 수정은 PATCH /api/me에 JSON으로 보낸다", async () => {
    const profile = { name: "가", department: "나", contact: "010-1234-5678" };
    const fetch = vi.fn<FetchLike>(async () => json(200, profile));
    const api = createApiClient({ fetch, lock: createInTabLock() });
    expect(await api.updateProfile(profile)).toEqual(profile);
    expect(call(fetch)).toEqual({
      path: "/api/me",
      method: "PATCH",
      body: JSON.stringify(profile),
    });
  });

  test("탈퇴는 POST /api/me/withdraw를 갱신 락 안에서 보낸다(쿠키를 지우는 응답)", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 204 }));
    const names: string[] = [];
    const api = createApiClient({
      fetch,
      lock: (name, task) => {
        names.push(name);
        return task();
      },
    });
    await api.withdraw();
    expect(call(fetch)).toMatchObject({ path: "/api/me/withdraw", method: "POST" });
    expect(names).toEqual(["erbdi-auth-refresh"]);
  });

  test("관리자 탈퇴 거부는 admin-withdrawal-denied 오류다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      problem(403, "admin-withdrawal-denied", "/api/me/withdraw"),
    );
    const api = createApiClient({ fetch, lock: createInTabLock() });
    await expect(api.withdraw()).rejects.toMatchObject({ code: "admin-withdrawal-denied" });
  });
});

describe("탈퇴 계정 응답", () => {
  test("어느 요청이든 account-withdrawn이면 처리 함수를 부르고 오류를 던진다", async () => {
    const onAccountWithdrawn = vi.fn();
    const fetch = vi.fn<FetchLike>(async () => problem(403, "account-withdrawn", "/api/requests"));
    const api = createApiClient({ fetch, lock: createInTabLock(), onAccountWithdrawn });
    await expect(api.listRequests()).rejects.toBeInstanceOf(ApiError);
    expect(onAccountWithdrawn).toHaveBeenCalledTimes(1);
  });

  test("다른 403(admin-required)에는 부르지 않는다", async () => {
    const handler = vi.fn();
    const fetch = vi.fn<FetchLike>(async () => problem(403, "admin-required", "/api/users"));
    const api = createApiClient({ fetch, lock: createInTabLock() });
    api.setAccountWithdrawnHandler(handler);
    await expect(api.listUsers()).rejects.toMatchObject({ code: "admin-required" });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("사용자 목록·신청 대상자 거름", () => {
  test("GET /api/users에 쪽 크기를 보낸다", async () => {
    const page = {
      items: [{ id: "0199d4f0-0000-7000-8000-000000000001", name: "가", department: "나" }],
      total: 1,
      page: 1,
      size: 100,
    };
    const fetch = vi.fn<FetchLike>(async () => json(200, page));
    const api = createApiClient({ fetch, lock: createInTabLock() });
    expect(await api.listUsers({ page: 1, size: 100 })).toEqual(page);
    expect(call(fetch).path).toBe("/api/users?page=1&size=100");
  });

  test("신청 목록은 renterId를 쿼리로 보낸다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, { items: [], total: 0, page: 1, size: 20, syncPending: false }),
    );
    const api = createApiClient({ fetch, lock: createInTabLock() });
    await api.listRequests({
      status: "RENTED",
      renterId: "0199d4f0-0000-7000-8000-000000000001",
      page: 1,
      size: 20,
    });
    expect(call(fetch).path).toBe(
      "/api/requests?status=RENTED&renterId=0199d4f0-0000-7000-8000-000000000001&page=1&size=20",
    );
  });

  test("신청 목록은 department를 쿼리로 보내고 글자를 인코딩한다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, { items: [], total: 0, page: 1, size: 20, syncPending: false }),
    );
    const api = createApiClient({ fetch, lock: createInTabLock() });
    await api.listRequests({ department: "R&D 1팀", page: 1, size: 20 });
    const path = call(fetch).path ?? "";
    expect(new URL(path, "http://localhost").searchParams.get("department")).toBe("R&D 1팀");
    expect(path).toBe(
      `/api/requests?${new URLSearchParams({ department: "R&D 1팀", page: "1", size: "20" })}`,
    );
  });
});

describe("장비 분류", () => {
  test("목록·추가·수정·삭제 경로와 메서드", async () => {
    const responses = [
      json(200, { items: [{ id: "1", name: "전자기기" }] }),
      json(201, { id: "2", name: "사무용품" }),
      json(200, { id: "2", name: "사무 용품" }),
      new Response(null, { status: 204 }),
    ];
    const fetch = vi.fn<FetchLike>(async () => responses.shift() ?? json(500, {}));
    const api = createApiClient({ fetch, lock: createInTabLock() });

    expect((await api.listCategories()).items).toHaveLength(1);
    expect(await api.createCategory({ name: "사무용품" })).toEqual({ id: "2", name: "사무용품" });
    await api.updateCategory("2", { name: "사무 용품" });
    await api.deleteCategory("2");

    expect(
      [0, 1, 2, 3].map((index) => [call(fetch, index).method, call(fetch, index).path]),
    ).toEqual([
      ["GET", "/api/equipment-categories"],
      ["POST", "/api/equipment-categories"],
      ["PATCH", "/api/equipment-categories/2"],
      ["DELETE", "/api/equipment-categories/2"],
    ]);
  });

  test("사용 중 분류 삭제는 category-in-use 오류다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      problem(409, "category-in-use", "/api/equipment-categories/1"),
    );
    const api = createApiClient({ fetch, lock: createInTabLock() });
    await expect(api.deleteCategory("1")).rejects.toMatchObject({ code: "category-in-use" });
  });

  test("장비 multipart에 분류를 넣는다. 빈 값은 미분류, 생략하면 넣지 않는다", () => {
    expect(buildEquipmentForm({ name: "a", categoryId: "3" }).get("categoryId")).toBe("3");
    expect(buildEquipmentForm({ name: "a", categoryId: "" }).get("categoryId")).toBe("");
    expect(buildEquipmentForm({ name: "a" }).has("categoryId")).toBe(false);
  });
});
