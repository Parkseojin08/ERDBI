// 장비 목록의 분류 거름(사용자 요청 2026-10-23): GET /equipment?categoryId=<분류 식별자|none>.
// 없으면 전체, none이면 미분류만, 없는 분류는 빈 목록이다. 검색어·페이지와 함께 쓰고 모든 역할이 쓴다.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

describe("장비 목록 분류 거름 (GET /equipment?categoryId)", () => {
  let ctx: TestApp;
  let admin: string;
  let renter: string;
  let camera: string;
  let laptop: string;

  async function signIn(name: string, isAdmin: boolean): Promise<string> {
    const wallet = createTestWallet();
    await ctx.users.create(
      { name, department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
      testSession(),
    );
    if (isAdmin) {
      ctx.chain.admins.add(wallet.address);
    }
    return (await login(ctx, wallet)).access;
  }

  async function createCategory(name: string): Promise<string> {
    const result = await ctx.categories.create(name);
    if (result.kind !== "ok") {
      throw new Error(`시험 분류를 만들지 못했다: ${result.kind}`);
    }
    return result.category.id;
  }

  const list = (query: string, access: string) =>
    request(ctx.server)
      .get(`/api/equipment${query}`)
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  async function names(query: string, access = renter): Promise<string[]> {
    const response = await list(query, access).expect(200);
    return response.body.items.map((item: { name: string }) => item.name);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await signIn("관리자", true);
    renter = await signIn("대여자", false);
    camera = await createCategory("카메라");
    laptop = await createCategory("노트북");
    await ctx.equipment.create({ name: "Canon 카메라", photoId: null, categoryId: camera });
    await ctx.equipment.create({ name: "Sony 카메라", photoId: null, categoryId: camera });
    await ctx.equipment.create({ name: "노트북 A", photoId: null, categoryId: laptop });
    await ctx.equipment.create({ name: "삼각대", photoId: null });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("분류 식별자로 거르면 그 분류의 장비만 오고 total도 거른 수다", async () => {
    const response = await list(`?categoryId=${camera}`, admin).expect(200);
    expect(response.body).toMatchObject({ total: 2, page: 1, size: 20, syncPending: false });
    expect(response.body.items).toEqual([
      expect.objectContaining({ name: "Sony 카메라", categoryId: camera, categoryName: "카메라" }),
      expect.objectContaining({ name: "Canon 카메라", categoryId: camera, categoryName: "카메라" }),
    ]);
    expect(await names(`?categoryId=${laptop}`)).toEqual(["노트북 A"]);
  });

  test("none이면 미분류 장비만 온다", async () => {
    const response = await list("?categoryId=none", admin).expect(200);
    expect(response.body.total).toBe(1);
    expect(response.body.items).toEqual([
      expect.objectContaining({ name: "삼각대", categoryId: null, categoryName: null }),
    ]);
  });

  test("없으면 전체, 앞뒤 공백은 없앤다", async () => {
    expect(await names("")).toHaveLength(4);
    expect(await names(`?categoryId=%20${laptop}%20`)).toEqual(["노트북 A"]);
    expect(await names("?categoryId=%20none%20")).toEqual(["삼각대"]);
  });

  test("없는 분류 식별자는 빈 목록(200)이다", async () => {
    const response = await list("?categoryId=999999", renter).expect(200);
    expect(response.body).toMatchObject({ items: [], total: 0, page: 1, size: 20 });
  });

  test("검색어·페이지와 함께 쓴다", async () => {
    expect(await names(`?q=sony&categoryId=${camera}`)).toEqual(["Sony 카메라"]);
    expect(await names(`?q=${encodeURIComponent("노트북")}&categoryId=${camera}`)).toEqual([]);
    expect(await names(`?q=${encodeURIComponent("삼각")}&categoryId=none`)).toEqual(["삼각대"]);

    const second = await list(`?categoryId=${camera}&page=2&size=1`, renter).expect(200);
    expect(second.body).toMatchObject({ total: 2, page: 2, size: 1 });
    expect(second.body.items.map((item: { name: string }) => item.name)).toEqual(["Canon 카메라"]);
  });

  test("대여자도 쓰고, 대여자 행에는 suspended 키가 없다. 관리자 행에는 있다", async () => {
    const renterPage = await list(`?categoryId=${camera}`, renter).expect(200);
    expect(renterPage.body.items).toHaveLength(2);
    for (const item of renterPage.body.items) {
      expect(item).not.toHaveProperty("suspended");
      expect(item).toHaveProperty("available", true);
    }

    const adminPage = await list(`?categoryId=${camera}`, admin).expect(200);
    for (const item of adminPage.body.items) {
      expect(item).toHaveProperty("suspended", false);
    }
  });

  test.each([
    "",
    "%20%20",
    "0",
    "01",
    "-1",
    "1.5",
    "abc",
    "NONE",
    "null",
    "9223372036854775808",
    "99999999999999999999",
  ])("형식이 아닌 categoryId=%s는 validation-failed(400, categoryId)", async (value) => {
    const response = await list(`?categoryId=${value}`, renter).expect(400);
    expect(response.body.code).toBe("validation-failed");
    expect(response.body.errors).toEqual([expect.objectContaining({ field: "categoryId" })]);
  });

  test("categoryId를 두 번 보내면 validation-failed(400, categoryId)", async () => {
    const response = await list(`?categoryId=${camera}&categoryId=none`, renter).expect(400);
    expect(response.body.code).toBe("validation-failed");
    expect(response.body.errors).toEqual([expect.objectContaining({ field: "categoryId" })]);
  });

  test("BIGINT 최댓값 식별자는 형식이 맞아 빈 목록이다", async () => {
    const response = await list("?categoryId=9223372036854775807", renter).expect(200);
    expect(response.body.total).toBe(0);
  });
});
