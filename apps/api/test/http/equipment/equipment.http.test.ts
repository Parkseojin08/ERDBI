// 장비 경로(백엔드 API 설계 5절, 개발 4단계 2.1): 등록·수정(관리자, multipart), 목록·상세·사진 조회(가입).
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const PHOTO_MAX_BYTES = 1024;

function file(head: readonly number[], length = 64): Buffer {
  const data = Buffer.alloc(length);
  data.set(head);
  return data;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

describe("장비 경로", () => {
  let ctx: TestApp;
  let admin: string;
  let renter: string;
  let adminWallet: TestWallet;

  async function signIn(name: string, isAdmin: boolean): Promise<[TestWallet, string]> {
    const wallet = createTestWallet();
    await ctx.users.create(
      { name, department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
      testSession(),
    );
    if (isAdmin) {
      ctx.chain.admins.add(wallet.address);
    }
    return [wallet, (await login(ctx, wallet)).access];
  }

  const call = (method: "get" | "post" | "patch", path: string, access?: string) => {
    const pending = request(ctx.server)[method](`/api/equipment${path}`);
    if (method !== "get") {
      pending.set("Origin", ctx.config.webOrigin);
    }
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  /** 관리자로 장비를 등록하고 식별자를 돌려준다. */
  async function register(name: string, photo?: Buffer): Promise<string> {
    const pending = call("post", "", admin).field("name", name);
    if (photo !== undefined) {
      pending.attach("photo", photo, "photo.bin");
    }
    const response = await pending.expect(201);
    return String(response.body.id);
  }

  beforeAll(async () => {
    ctx = await createTestApp({ config: { photoMaxBytes: PHOTO_MAX_BYTES } });
    [adminWallet, admin] = await signIn("관리자", true);
    [, renter] = await signIn("대여자", false);
  });

  beforeEach(() => {
    ctx.chain.admins.add(adminWallet.address);
    ctx.chain.unavailable = false;
    ctx.photos.failPut = false;
    ctx.photos.failGet = false;
    ctx.photos.failDelete = false;
    ctx.photos.calls.length = 0;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("권한", () => {
    test("로그인하지 않으면 모든 경로가 unauthenticated(401)", async () => {
      for (const send of [
        () => call("get", ""),
        () => call("get", "/1"),
        () => call("get", "/1/photo"),
        () => call("post", "").field("name", "x"),
        () => call("patch", "/1").field("name", "x"),
      ]) {
        expect((await send().expect(401)).body.code).toBe("unauthenticated");
      }
    });

    test("가입 전에는 not-registered(403)", async () => {
      const { access } = await login(ctx, createTestWallet());
      expect((await call("get", "", access).expect(403)).body.code).toBe("not-registered");
      expect((await call("post", "", access).field("name", "x").expect(403)).body.code).toBe(
        "not-registered",
      );
    });

    test("대여자의 등록·수정은 admin-required(403)이고 사진을 올리지 않는다", async () => {
      const id = await register("기존 장비");
      const before = (await ctx.equipment.search({ limit: 100, offset: 0 })).total;
      ctx.photos.calls.length = 0;

      const created = await call("post", "", renter)
        .field("name", "대여자 장비")
        .attach("photo", file(PNG), "a.png")
        .expect(403);
      expect(created.headers["content-type"]).toContain("application/problem+json");
      expect(created.body).toMatchObject({ status: 403, code: "admin-required" });

      const updated = await call("patch", `/${id}`, renter).field("name", "바꿈").expect(403);
      expect(updated.body.code).toBe("admin-required");

      expect((await ctx.equipment.search({ limit: 100, offset: 0 })).total).toBe(before);
      expect((await ctx.equipment.findById(id))?.name).toBe("기존 장비");
      expect(ctx.photos.calls).toEqual([]);
    });

    test("대여자도 목록·상세·사진을 조회한다", async () => {
      const id = await register("조회 장비", file(PNG));

      await call("get", "", renter).expect(200);
      await call("get", `/${id}`, renter).expect(200);
      await call("get", `/${id}/photo`, renter).expect(200);
    });

    test("관리자 해제 직후 같은 토큰의 등록·수정이 거부된다", async () => {
      const id = await register("해제 전 장비");
      ctx.chain.admins.delete(adminWallet.address);

      expect((await call("post", "", admin).field("name", "x").expect(403)).body.code).toBe(
        "admin-required",
      );
      expect((await call("patch", `/${id}`, admin).field("name", "x").expect(403)).body.code).toBe(
        "admin-required",
      );
      // 조회는 그대로 된다.
      await call("get", `/${id}`, admin).expect(200);
    });

    test("노드를 읽지 못하면 등록·목록·상세는 chain-unavailable(503)", async () => {
      const id = await register("기존 장비");
      ctx.chain.unavailable = true;
      expect((await call("post", "", admin).field("name", "x").expect(503)).body.code).toBe(
        "chain-unavailable",
      );
      expect((await call("get", "", admin).expect(503)).body.code).toBe("chain-unavailable");
      expect((await call("get", `/${id}`, admin).expect(503)).body.code).toBe("chain-unavailable");
    });

    test("Origin이 없거나 다르면 등록·수정은 origin-not-allowed(403)", async () => {
      const cookie = cookieHeader({ erbdi_access: admin });
      const missing = await request(ctx.server)
        .post("/api/equipment")
        .set("Cookie", cookie)
        .field("name", "x")
        .expect(403);
      expect(missing.body.code).toBe("origin-not-allowed");
      const other = await request(ctx.server)
        .patch("/api/equipment/1")
        .set("Cookie", cookie)
        .set("Origin", "http://evil.example")
        .field("name", "x")
        .expect(403);
      expect(other.body.code).toBe("origin-not-allowed");
    });
  });

  describe("등록 (POST /equipment)", () => {
    test("사진 없는 장비를 등록한다. 장비명의 앞뒤 공백은 없앤다", async () => {
      const response = await call("post", "", admin).field("name", "  노트북 A  ").expect(201);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        id: expect.stringMatching(/^[1-9]\d*$/),
        name: "노트북 A",
        hasPhoto: false,
        categoryId: null,
        categoryName: null,
        suspended: false,
      });
      expect(ctx.photos.calls).toEqual([]);
    });

    test.each([
      ["JPEG", JPEG, "image/jpeg"],
      ["PNG", PNG, "image/png"],
      ["WebP", WEBP, "image/webp"],
    ])("%s 사진을 저장하고 판단한 형식을 Content-Type으로 둔다", async (_name, head, type) => {
      // 요청이 적은 Content-Type·파일 이름은 믿지 않는다.
      const response = await call("post", "", admin)
        .field("name", "카메라")
        .attach("photo", file(head), { filename: "x.txt", contentType: "text/plain" })
        .expect(201);

      expect(response.body.hasPhoto).toBe(true);
      const stored = await ctx.equipment.findById(String(response.body.id));
      expect(ctx.photos.objects.get(stored?.photoId ?? "")?.contentType).toBe(type);
    });

    test.each([
      ["없음", undefined],
      ["빈 값", ""],
      ["공백만", "   "],
      ["101자", "가".repeat(101)],
    ])("장비명 %s: validation-failed(400)", async (_name, value) => {
      const pending = call("post", "", admin);
      // 텍스트 필드가 하나도 없어도 multipart 본문이 되게 사진을 붙인다.
      pending.attach("photo", file(PNG), "a.png");
      if (value !== undefined) {
        pending.field("name", value);
      }
      const response = await pending.expect(400);

      expect(response.body).toMatchObject({
        code: "validation-failed",
        errors: [expect.objectContaining({ field: "name" })],
      });
      expect(ctx.photos.calls).toEqual([]);
    });

    test("장비명 100자는 통과한다", async () => {
      await call("post", "", admin).field("name", "가".repeat(100)).expect(201);
    });

    test("허용 외 형식은 photo-type-unsupported(415)이고 저장하지 않는다", async () => {
      const response = await call("post", "", admin)
        .field("name", "카메라")
        .attach("photo", file(GIF), { filename: "a.png", contentType: "image/png" })
        .expect(415);

      expect(response.body).toMatchObject({ status: 415, code: "photo-type-unsupported" });
      expect(ctx.photos.calls).toEqual([]);
    });

    test("크기 상한과 같으면 통과, 1바이트 넘으면 photo-too-large(413)", async () => {
      await call("post", "", admin)
        .field("name", "상한")
        .attach("photo", file(PNG, PHOTO_MAX_BYTES), "a.png")
        .expect(201);

      ctx.photos.calls.length = 0;
      const response = await call("post", "", admin)
        .field("name", "초과")
        .attach("photo", file(PNG, PHOTO_MAX_BYTES + 1), "a.png")
        .expect(413);
      expect(response.body).toMatchObject({ status: 413, code: "photo-too-large" });
      expect(ctx.photos.calls).toEqual([]);
    });

    test("빈 파일은 validation-failed(400, photo)", async () => {
      const response = await call("post", "", admin)
        .field("name", "카메라")
        .attach("photo", Buffer.alloc(0), "a.png")
        .expect(400);
      expect(response.body.errors).toEqual([expect.objectContaining({ field: "photo" })]);
    });

    test("다른 이름의 파일·파일 2개·정의되지 않은 필드는 validation-failed(400)", async () => {
      const wrongField = await call("post", "", admin)
        .field("name", "x")
        .attach("image", file(PNG), "a.png")
        .expect(400);
      expect(wrongField.body.code).toBe("validation-failed");

      const twoFiles = await call("post", "", admin)
        .field("name", "x")
        .attach("photo", file(PNG), "a.png")
        .attach("photo", file(PNG), "b.png")
        .expect(400);
      expect(twoFiles.body.code).toBe("validation-failed");

      const extraField = await call("post", "", admin)
        .field("name", "x")
        .field("photoId", "abc")
        .expect(400);
      expect(extraField.body.code).toBe("validation-failed");
      expect(ctx.photos.calls).toEqual([]);
    });

    test("multipart가 아닌 본문은 unsupported-media-type(415)", async () => {
      const response = await call("post", "", admin).send({ name: "x" }).expect(415);
      expect(response.body.code).toBe("unsupported-media-type");
    });

    test("R2에 저장하지 못하면 storage-unavailable(503)이고 장비를 만들지 않는다", async () => {
      const before = (await ctx.equipment.search({ limit: 100, offset: 0 })).total;
      ctx.photos.failPut = true;

      const response = await call("post", "", admin)
        .field("name", "카메라")
        .attach("photo", file(PNG), "a.png")
        .expect(503);

      expect(response.body).toMatchObject({ status: 503, code: "storage-unavailable" });
      expect(response.body.detail).toBeUndefined();
      expect((await ctx.equipment.search({ limit: 100, offset: 0 })).total).toBe(before);
    });
  });

  describe("수정 (PATCH /equipment/{id})", () => {
    test("장비명만 바꾼다", async () => {
      const id = await register("이전 이름", file(PNG));
      ctx.photos.calls.length = 0;

      const response = await call("patch", `/${id}`, admin).field("name", " 새 이름 ").expect(200);

      expect(response.body).toEqual({
        id,
        name: "새 이름",
        hasPhoto: true,
        categoryId: null,
        categoryName: null,
        suspended: false,
      });
      expect(ctx.photos.calls).toEqual([]);
    });

    test("사진만 바꾼다: 새 객체 저장 뒤 이전 객체를 지운다", async () => {
      const id = await register("카메라", file(PNG));
      const oldId = (await ctx.equipment.findById(id))?.photoId ?? "";
      ctx.photos.calls.length = 0;

      const response = await call("patch", `/${id}`, admin)
        .attach("photo", file(JPEG), "b.jpg")
        .expect(200);

      const newId = (await ctx.equipment.findById(id))?.photoId ?? "";
      expect(response.body).toEqual({
        id,
        name: "카메라",
        hasPhoto: true,
        categoryId: null,
        categoryName: null,
        suspended: false,
      });
      expect(newId).not.toBe(oldId);
      expect(ctx.photos.calls).toEqual([`put ${newId}`, `delete ${oldId}`]);
      expect(ctx.photos.objects.has(oldId)).toBe(false);
      expect(ctx.photos.objects.get(newId)?.contentType).toBe("image/jpeg");
    });

    test("사진이 없던 장비에 사진을 더한다", async () => {
      const id = await register("삼각대");

      const response = await call("patch", `/${id}`, admin)
        .attach("photo", file(WEBP), "a.webp")
        .expect(200);
      expect(response.body.hasPhoto).toBe(true);
    });

    test("이전 객체 삭제가 실패해도 수정은 성공이다", async () => {
      const id = await register("카메라", file(PNG));
      ctx.photos.failDelete = true;

      await call("patch", `/${id}`, admin).attach("photo", file(JPEG), "b.jpg").expect(200);
    });

    test("바꿀 값이 없으면 validation-failed(400)", async () => {
      const id = await register("카메라");
      const response = await call("patch", `/${id}`, admin)
        .set("Content-Type", "multipart/form-data; boundary=x")
        .send("--x--\r\n")
        .expect(400);
      expect(response.body.code).toBe("validation-failed");
    });

    test("빈 장비명·허용 외 형식·크기 초과를 거부하고 장비는 그대로다", async () => {
      const id = await register("카메라", file(PNG));
      const before = await ctx.equipment.findById(id);

      expect((await call("patch", `/${id}`, admin).field("name", "  ").expect(400)).body.code).toBe(
        "validation-failed",
      );
      expect(
        (await call("patch", `/${id}`, admin).attach("photo", file(GIF), "a.gif").expect(415)).body
          .code,
      ).toBe("photo-type-unsupported");
      expect(
        (
          await call("patch", `/${id}`, admin)
            .attach("photo", file(PNG, PHOTO_MAX_BYTES + 1), "a.png")
            .expect(413)
        ).body.code,
      ).toBe("photo-too-large");
      expect(await ctx.equipment.findById(id)).toEqual(before);
    });

    test.each(["999999", "0", "abc", "1.5", "99999999999999999999"])(
      "없는 장비 %s: not-found(404)이고 사진을 올리지 않는다",
      async (id) => {
        const response = await call("patch", `/${id}`, admin)
          .field("name", "x")
          .attach("photo", file(PNG), "a.png")
          .expect(404);
        expect(response.body.code).toBe("not-found");
        expect(ctx.photos.calls).toEqual([]);
      },
    );
  });

  describe("목록·상세 (GET /equipment, GET /equipment/{id})", () => {
    let listCtx: TestApp;
    let access: string;

    beforeAll(async () => {
      listCtx = await createTestApp();
      const wallet = createTestWallet();
      await listCtx.users.create(
        {
          name: "대여자",
          department: "부서",
          contact: "010-1234-5678",
          walletAddress: wallet.address,
        },
        testSession(),
      );
      access = (await login(listCtx, wallet)).access;
      for (const name of ["노트북 A", "노트북 B", "Canon 카메라"]) {
        await listCtx.equipment.create({ name, photoId: null });
      }
      listCtx.equipment.unavailable.add("2");
    });

    afterAll(async () => {
      await listCtx.app.close();
    });

    const list = (query: string) =>
      request(listCtx.server)
        .get(`/api/equipment${query}`)
        .set("Cookie", cookieHeader({ erbdi_access: access }));

    async function names(q: string): Promise<string[]> {
      const response = await list(`?q=${encodeURIComponent(q)}`).expect(200);
      return response.body.items.map((item: { name: string }) => item.name);
    }

    test("전체 목록: 최근 등록 순, 대여 가능 여부, 기본 page 1·size 20", async () => {
      const response = await list("").expect(200);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        items: [
          {
            id: "3",
            name: "Canon 카메라",
            hasPhoto: false,
            categoryId: null,
            categoryName: null,
            available: true,
            pending: false,
          },
          {
            id: "2",
            name: "노트북 B",
            hasPhoto: false,
            categoryId: null,
            categoryName: null,
            available: false,
            pending: false,
          },
          {
            id: "1",
            name: "노트북 A",
            hasPhoto: false,
            categoryId: null,
            categoryName: null,
            available: true,
            pending: false,
          },
        ],
        total: 3,
        page: 1,
        size: 20,
        syncPending: false,
      });
    });

    test("장비명 검색(대소문자 구분 없음, 앞뒤 공백 제거)", async () => {
      expect(await names("노트북")).toEqual(["노트북 B", "노트북 A"]);
      expect(await names(" canon ")).toEqual(["Canon 카메라"]);
      expect(await names("없는 장비")).toEqual([]);
      expect(await names("")).toHaveLength(3);
    });

    test("페이지 번호와 크기로 나눈다", async () => {
      const response = await list("?page=2&size=2").expect(200);
      expect(response.body).toMatchObject({ total: 3, page: 2, size: 2 });
      expect(response.body.items.map((item: { id: string }) => item.id)).toEqual(["1"]);
    });

    test.each([
      "?page=0",
      "?page=abc",
      "?page=1.5",
      "?page=1e300",
      "?page=1000000001",
      "?size=0",
      "?size=101",
      "?page=",
      `?q=${"가".repeat(101)}`,
      "?sort=name",
    ])("잘못된 쿼리 %s: validation-failed(400)", async (query) => {
      const response = await list(query).expect(400);
      expect(response.body.code).toBe("validation-failed");
    });

    test("size 100은 통과한다", async () => {
      expect((await list("?size=100").expect(200)).body.size).toBe(100);
    });

    test("페이지 번호 상한(1000000000)은 통과하고 빈 페이지다", async () => {
      const response = await list("?page=1000000000").expect(200);
      expect(response.body).toMatchObject({ items: [], total: 3, page: 1_000_000_000 });
    });

    test("상세: 장비명과 사진 유무, 대여 가능 여부와 처리 중", async () => {
      const response = await list("/1").expect(200);
      expect(response.body).toEqual({
        id: "1",
        name: "노트북 A",
        hasPhoto: false,
        categoryId: null,
        categoryName: null,
        available: true,
        pending: false,
      });
    });

    test.each(["/999", "/0", "/abc", "/-1"])("상세 %s: not-found(404)", async (path) => {
      expect((await list(path).expect(404)).body.code).toBe("not-found");
    });
  });

  describe("사진 조회 (GET /equipment/{id}/photo)", () => {
    test("저장한 바이트와 형식을 그대로 돌려준다", async () => {
      const photo = file(WEBP, 200);
      const id = await register("카메라", photo);

      const response = await call("get", `/${id}/photo`, renter).buffer(true).expect(200);

      expect(response.headers["content-type"]).toBe("image/webp");
      expect(response.headers["content-length"]).toBe("200");
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.compare(response.body, photo)).toBe(0);
    });

    test("교체한 뒤에는 새 사진을 돌려준다", async () => {
      const id = await register("카메라", file(PNG));
      const next = file(JPEG, 80);
      await call("patch", `/${id}`, admin).attach("photo", next, "b.jpg").expect(200);

      const response = await call("get", `/${id}/photo`, renter).buffer(true).expect(200);
      expect(response.headers["content-type"]).toBe("image/jpeg");
      expect(Buffer.compare(response.body, next)).toBe(0);
    });

    test("사진이 없는 장비·없는 장비·객체가 없는 사진은 not-found(404)", async () => {
      const noPhoto = await register("삼각대");
      const lost = await register("카메라", file(PNG));
      ctx.photos.objects.delete((await ctx.equipment.findById(lost))?.photoId ?? "");

      for (const path of [`/${noPhoto}/photo`, "/999999/photo", "/abc/photo", `/${lost}/photo`]) {
        const response = await call("get", path, renter).expect(404);
        expect(response.headers["content-type"]).toContain("application/problem+json");
        expect(response.body.code).toBe("not-found");
      }
    });

    test("R2를 읽지 못하면 storage-unavailable(503)", async () => {
      const id = await register("카메라", file(PNG));
      ctx.photos.failGet = true;

      const response = await call("get", `/${id}/photo`, renter).expect(503);
      expect(response.body.code).toBe("storage-unavailable");
    });
  });
});
