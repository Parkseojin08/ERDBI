// 장비 분류 경로(2026-10-22 결정): 목록은 가입한 사용자, 생성·수정·삭제는 관리자.
// 사용 중인 분류 삭제는 거부하고, 장비 등록·수정에서 분류 식별자를 고른다(없으면 미분류).
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

describe("장비 분류 경로", () => {
  let ctx: TestApp;
  let adminWallet: TestWallet;
  let admin: string;
  let renter: string;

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

  const categories = (
    method: "get" | "post" | "patch" | "delete",
    path: string,
    access?: string,
  ) => {
    const pending = request(ctx.server)[method](`/api/equipment-categories${path}`);
    if (method !== "get") {
      pending.set("Origin", ctx.config.webOrigin);
    }
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  const equipment = (method: "post" | "patch", path: string, access: string) => {
    const pending = request(ctx.server);
    return (
      method === "post"
        ? pending.post(`/api/equipment${path}`)
        : pending.patch(`/api/equipment${path}`)
    )
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    [adminWallet, admin] = await signIn("관리자", true);
    [, renter] = await signIn("대여자", false);
  });

  beforeEach(() => {
    ctx.chain.admins.add(adminWallet.address);
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("권한", () => {
    test("가입하지 않은 지갑의 목록 조회는 not-registered(403)", async () => {
      const unregistered = (await login(ctx, createTestWallet())).access;
      const response = await categories("get", "", unregistered).expect(403);
      expect(response.body).toMatchObject({
        code: "not-registered",
        instance: "/api/equipment-categories",
      });
    });

    test("대여자는 목록을 보지만 생성·수정·삭제는 admin-required(403)", async () => {
      await categories("get", "", renter).expect(200);
      const created = await categories("post", "", renter).send({ name: "사무용품" }).expect(403);
      expect(created.body.code).toBe("admin-required");
      await categories("patch", "/1", renter).send({ name: "다른 이름" }).expect(403);
      await categories("delete", "/1", renter).expect(403);
    });

    test("로그인하지 않으면 unauthenticated(401)", async () => {
      const response = await categories("get", "").expect(401);
      expect(response.body.code).toBe("unauthenticated");
    });
  });

  describe("생성·목록·수정", () => {
    test("관리자가 만들고 목록에 나온다(앞뒤 공백은 없앤다)", async () => {
      const created = await categories("post", "", admin)
        .send({ name: "  전자기기  " })
        .expect(201);
      expect(created.body).toEqual({ id: "1", name: "전자기기" });

      const list = await categories("get", "", renter).expect(200);
      expect(list.body).toEqual({ items: [{ id: "1", name: "전자기기" }] });
    });

    test("같은 이름이면 category-name-taken(409)", async () => {
      await categories("post", "", admin).send({ name: "사무용품" }).expect(201);
      const response = await categories("post", "", admin).send({ name: "사무용품" }).expect(409);
      expect(response.body).toMatchObject({
        code: "category-name-taken",
        instance: "/api/equipment-categories",
      });
    });

    test("빈 이름이나 길이 초과는 validation-failed(400)", async () => {
      const blank = await categories("post", "", admin).send({ name: "   " }).expect(400);
      expect(blank.body.code).toBe("validation-failed");
      const long = await categories("post", "", admin)
        .send({ name: "가".repeat(51) })
        .expect(400);
      expect(long.body.code).toBe("validation-failed");
    });

    test("이름을 바꾼다. 없는 분류는 not-found(404), 이름이 겹치면 category-name-taken(409)", async () => {
      await categories("post", "", admin).send({ name: "A" }).expect(201);
      await categories("post", "", admin).send({ name: "B" }).expect(201);

      const renamed = await categories("patch", "/1", admin).send({ name: "C" }).expect(200);
      expect(renamed.body).toEqual({ id: "1", name: "C" });

      const missing = await categories("patch", "/999", admin).send({ name: "D" }).expect(404);
      expect(missing.body.code).toBe("not-found");
      const malformed = await categories("patch", "/abc", admin).send({ name: "D" }).expect(404);
      expect(malformed.body.code).toBe("not-found");

      const taken = await categories("patch", "/1", admin).send({ name: "B" }).expect(409);
      expect(taken.body.code).toBe("category-name-taken");
    });
  });

  describe("삭제", () => {
    test("쓰는 장비가 없으면 삭제하고 목록에서 빠진다", async () => {
      const created = await categories("post", "", admin).send({ name: "임시" }).expect(201);
      const categoryId = String(created.body.id);
      await categories("delete", `/${categoryId}`, admin).expect(204);
      const list = await categories("get", "", renter).expect(200);
      expect(list.body.items.map((item: { id: string }) => item.id)).not.toContain(categoryId);
    });

    test("장비가 쓰는 분류는 category-in-use(409)로 거부한다", async () => {
      const created = await categories("post", "", admin).send({ name: "사용중" }).expect(201);
      const categoryId = String(created.body.id);
      await ctx.equipment.create({ name: "노트북", photoId: null, categoryId });

      const response = await categories("delete", `/${categoryId}`, admin).expect(409);
      expect(response.body.code).toBe("category-in-use");
      const list = await categories("get", "", renter).expect(200);
      expect(list.body.items.map((item: { name: string }) => item.name)).toContain("사용중");
    });

    test("없는 분류는 not-found(404)", async () => {
      const response = await categories("delete", "/999", admin).expect(404);
      expect(response.body.code).toBe("not-found");
    });
  });

  describe("장비의 분류 지정", () => {
    test("등록할 때 분류를 고르면 응답에 분류 식별자와 이름이 나온다", async () => {
      const created = await categories("post", "", admin).send({ name: "카메라류" }).expect(201);
      const categoryId = String(created.body.id);

      const response = await equipment("post", "", admin)
        .field("name", "DSLR")
        .field("categoryId", categoryId)
        .expect(201);
      expect(response.body).toEqual({
        id: expect.any(String),
        name: "DSLR",
        hasPhoto: false,
        categoryId,
        categoryName: "카메라류",
        suspended: false,
      });
    });

    test("분류를 고르지 않으면 미분류(null)다", async () => {
      const response = await equipment("post", "", admin).field("name", "마우스").expect(201);
      expect(response.body).toMatchObject({ categoryId: null, categoryName: null });
    });

    test("없는 분류 식별자는 validation-failed(400)이고 장비를 만들지 않는다", async () => {
      const response = await equipment("post", "", admin)
        .field("name", "없는분류")
        .field("categoryId", "999")
        .expect(400);
      expect(response.body.code).toBe("validation-failed");
      expect(response.body.errors).toEqual([expect.objectContaining({ field: "categoryId" })]);
      expect(ctx.equipment.hasCategory("999")).toBe(false);
    });

    test("형식이 맞지 않는 분류 식별자는 validation-failed(400)", async () => {
      const response = await equipment("post", "", admin)
        .field("name", "형식오류")
        .field("categoryId", "12a")
        .expect(400);
      expect(response.body.code).toBe("validation-failed");
    });

    test("수정에서 분류만 바꾸고, 빈 값을 넣으면 미분류로 되돌린다", async () => {
      const created = await categories("post", "", admin).send({ name: "가구" }).expect(201);
      const categoryId = String(created.body.id);
      const made = await equipment("post", "", admin).field("name", "의자").expect(201);
      const id = String(made.body.id);

      const assigned = await equipment("patch", `/${id}`, admin)
        .field("categoryId", categoryId)
        .expect(200);
      expect(assigned.body).toMatchObject({ name: "의자", categoryId, categoryName: "가구" });

      const cleared = await equipment("patch", `/${id}`, admin).field("categoryId", "").expect(200);
      expect(cleared.body).toMatchObject({ name: "의자", categoryId: null, categoryName: null });
    });

    test("수정에서 분류를 넣지 않으면 그대로 둔다", async () => {
      const created = await categories("post", "", admin).send({ name: "그대로" }).expect(201);
      const categoryId = String(created.body.id);
      const made = await equipment("post", "", admin)
        .field("name", "책상")
        .field("categoryId", categoryId)
        .expect(201);
      const id = String(made.body.id);

      const renamed = await equipment("patch", `/${id}`, admin)
        .field("name", "큰 책상")
        .expect(200);
      expect(renamed.body).toMatchObject({ name: "큰 책상", categoryId, categoryName: "그대로" });
    });
  });
});
