import { describe, expect, test, vi } from "vitest";
import {
  ApiError,
  buildEquipmentForm,
  createApiClient,
  createInTabLock,
  equipmentPhotoPath,
  type FetchLike,
} from "./api-client.ts";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const equipment = {
  id: "12",
  name: "노트북",
  hasPhoto: false,
  categoryId: null,
  categoryName: null,
  suspended: false,
};
// 대여자 상세에는 suspended가 없다.
const { suspended: _suspended, ...equipmentBase } = equipment;
const equipmentDetail = { ...equipmentBase, available: true, pending: false };
const requester = {
  name: "가",
  department: "나",
  contact: "010-1234-5678",
  address: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
};
const rental = {
  id: "7",
  equipment: { id: "12", name: "노트북" },
  reason: "행사",
  status: "REQUESTED",
  requester,
  pending: false,
};

function client(fetch: FetchLike) {
  return createApiClient({ fetch, lock: createInTabLock() });
}

const photoTooLarge: FetchLike = async () =>
  new Response(
    JSON.stringify({
      type: "urn:erbdi:problem:photo-too-large",
      title: "t",
      status: 413,
      instance: "/api/equipment",
      code: "photo-too-large",
    }),
    { status: 413, headers: { "Content-Type": "application/problem+json" } },
  );

const badgeActive: FetchLike = async () =>
  new Response(
    JSON.stringify({
      type: "urn:erbdi:problem:equipment-badge-active",
      title: "t",
      status: 409,
      instance: "/api/equipment/12/suspend",
      code: "equipment-badge-active",
    }),
    { status: 409, headers: { "Content-Type": "application/problem+json" } },
  );

const unknownStatus: FetchLike = async () =>
  json(200, { items: [{ ...rental, status: "DONE" }], total: 1, page: 1, size: 20 });

describe("장비", () => {
  test("목록은 검색어·쪽을 쿼리로 보내고, 값이 없는 항목은 보내지 않는다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, {
        items: [{ ...equipmentBase, available: true, pending: false }],
        total: 1,
        page: 2,
        size: 20,
        syncPending: false,
      }),
    );

    const page = await client(fetch).listEquipment({ q: "노트", page: 2, size: 20 });

    expect(page.items[0]?.available).toBe(true);
    expect(page.syncPending).toBe(false);
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe(`/api/equipment?q=${encodeURIComponent("노트")}&page=2&size=20`);
    expect(init?.method).toBe("GET");

    await client(fetch).listEquipment({ q: undefined });
    expect(fetch.mock.calls[1]?.[0]).toBe("/api/equipment");

    // 분류 거름: 식별자·none을 그대로 보내고, 없으면 보내지 않는다.
    await client(fetch).listEquipment({ q: "노트", categoryId: "3", page: 1, size: 20 });
    expect(fetch.mock.calls[2]?.[0]).toBe(
      `/api/equipment?q=${encodeURIComponent("노트")}&categoryId=3&page=1&size=20`,
    );
    await client(fetch).listEquipment({ categoryId: "none" });
    expect(fetch.mock.calls[3]?.[0]).toBe("/api/equipment?categoryId=none");
    await client(fetch).listEquipment({ categoryId: undefined, page: 2 });
    expect(fetch.mock.calls[4]?.[0]).toBe("/api/equipment?page=2");
  });

  test("상세는 경로의 {id}를 식별자로 바꾼다", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(200, equipmentDetail));
    await expect(client(fetch).getEquipment("12")).resolves.toEqual(equipmentDetail);
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/equipment/12");
  });

  test("holder가 있으면 관리자 상세로 받는다", async () => {
    const admin = {
      ...equipmentDetail,
      available: false,
      suspended: false,
      holder: {
        badgeId: "3",
        borrower: { ...requester, address: requester.address },
        badgeStatus: "RENTED",
        mismatch: false,
        mismatchReasons: [],
      },
    };
    const fetch = vi.fn<FetchLike>(async () => json(200, admin));
    await expect(client(fetch).getEquipment("12")).resolves.toEqual(admin);
  });

  test("등록은 multipart로 보내고 Content-Type을 직접 적지 않는다", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(201, equipment));
    const photo = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });

    await client(fetch).createEquipment({ name: "노트북", photo });

    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/api/equipment");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ Accept: "application/json" });
    const form = init?.body;
    if (!(form instanceof FormData)) throw new Error("본문이 FormData가 아니다");
    expect(form.get("name")).toBe("노트북");
    expect(form.get("photo")).toBeInstanceOf(File);
  });

  test("사진 없이 등록하면 photo 항목을 넣지 않는다", () => {
    const form = buildEquipmentForm({ name: "노트북", photo: null });
    expect([...form.keys()]).toEqual(["name"]);
    expect([...buildEquipmentForm({ photo: null }).keys()]).toEqual([]);
  });

  test("수정은 PATCH로 보낸다", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(200, equipment));
    await client(fetch).updateEquipment("12", { name: "새 이름" });
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/api/equipment/12");
    expect(init?.method).toBe("PATCH");
  });

  test("관리자 목록은 행마다 suspended가 있는 응답으로 받는다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, {
        items: [{ ...equipmentBase, available: false, pending: false, suspended: true }],
        total: 1,
        page: 1,
        size: 20,
        syncPending: false,
      }),
    );
    const page = await client(fetch).listEquipment();
    const [item] = page.items;
    expect(item && "suspended" in item ? item.suspended : undefined).toBe(true);
  });

  test("대여자 목록(suspended 없음)도 받고, 행 형식이 다르면 형식 오류로 본다", async () => {
    const renter = vi.fn<FetchLike>(async () =>
      json(200, {
        items: [{ ...equipmentBase, available: false, pending: false }],
        total: 1,
        page: 1,
        size: 20,
        syncPending: false,
      }),
    );
    const page = await client(renter).listEquipment();
    expect(page.items[0] && "suspended" in page.items[0]).toBe(false);

    const broken = vi.fn<FetchLike>(async () =>
      json(200, { items: [{ id: "12" }], total: 1, page: 1, size: 20, syncPending: false }),
    );
    await expect(client(broken).listEquipment()).rejects.toThrow("명세");
  });

  test("suspended가 있으면 holder가 없어도 관리자 상세로 받는다", async () => {
    const admin = { ...equipmentDetail, available: false, suspended: true };
    const fetch = vi.fn<FetchLike>(async () => json(200, admin));
    const detail = await client(fetch).getEquipment("12");
    expect("suspended" in detail && detail.suspended).toBe(true);
  });

  test("holder만 있고 suspended가 없는 관리자 상세는 형식 오류로 본다", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(200, { ...equipmentDetail, holder: null }));
    await expect(client(fetch).getEquipment("12")).rejects.toThrow("명세");
  });

  test("사용 중지·재개는 본문 없이 POST로 보내고 장비를 받는다", async () => {
    const fetch = vi.fn<FetchLike>(async (path) =>
      json(200, { ...equipment, suspended: path.endsWith("/suspend") }),
    );
    await expect(client(fetch).suspendEquipment("12")).resolves.toEqual({
      ...equipment,
      suspended: true,
    });
    await expect(client(fetch).resumeEquipment("12")).resolves.toEqual({
      ...equipment,
      suspended: false,
    });
    const [suspendPath, suspendInit] = fetch.mock.calls[0] ?? [];
    expect(suspendPath).toBe("/api/equipment/12/suspend");
    expect(suspendInit?.method).toBe("POST");
    expect(suspendInit?.body).toBeUndefined();
    expect(fetch.mock.calls[1]?.[0]).toBe("/api/equipment/12/resume");
  });

  test("대여권이 유효한 장비의 중지는 equipment-badge-active로 받는다", async () => {
    const error = await client(badgeActive)
      .suspendEquipment("12")
      .catch((cause: unknown) => cause);
    if (!(error instanceof ApiError)) throw new Error("ApiError가 아니다");
    expect(error.code).toBe("equipment-badge-active");
  });

  test("사진 주소는 /api 아래 경로다", () => {
    expect(equipmentPhotoPath("12")).toBe("/api/equipment/12/photo");
  });

  test("사진 오류 코드를 ApiError의 code로 받는다", async () => {
    const error = await client(photoTooLarge)
      .createEquipment({ name: "a" })
      .catch((cause: unknown) => cause);
    if (!(error instanceof ApiError)) throw new Error("ApiError가 아니다");
    expect(error.code).toBe("photo-too-large");
  });
});

describe("신청", () => {
  test("등록은 JSON으로 보낸다", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(201, rental));
    const result = await client(fetch).createRequest({ equipmentId: "12", reason: "행사" });
    expect(result.status).toBe("REQUESTED");
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/api/requests");
    expect(init?.body).toBe(JSON.stringify({ equipmentId: "12", reason: "행사" }));
  });

  test("목록은 상태·쪽을 쿼리로 보낸다", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      json(200, { items: [rental], total: 1, page: 1, size: 20, syncPending: false }),
    );
    await client(fetch).listRequests({ status: "RENTED", page: 1 });
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/requests?status=RENTED&page=1");
  });

  test("명세에 없는 상태 값이 오면 형식 오류로 본다", async () => {
    await expect(client(unknownStatus).listRequests()).rejects.toThrow("명세");
  });
});
