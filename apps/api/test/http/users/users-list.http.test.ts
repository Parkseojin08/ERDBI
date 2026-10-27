// 사용자 목록 경로(GET /api/users, 관리자 전용). 2026-10-22 사용자 결정.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const CONTACT = "010-9999-0000";

describe("GET /api/users (사용자 목록, 관리자)", () => {
  let ctx: TestApp;
  let adminAccess: string;
  let renterAccess: string;
  let unregisteredAccess: string;
  let withdrawn: TestWallet;

  /** 가입 사용자를 만든다. 지갑 주소와 users.id를 돌려준다. */
  async function addUser(name: string): Promise<{ wallet: TestWallet; id: string }> {
    const wallet = createTestWallet();
    const user = await ctx.users.create(
      { name, department: "부서", contact: CONTACT, walletAddress: wallet.address },
      testSession(),
    );
    if (user === null) {
      throw new Error("테스트 사용자 생성 실패");
    }
    return { wallet, id: user.id };
  }

  const list = (access: string, query = "") =>
    request(ctx.server)
      .get(`/api/users${query}`)
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  beforeAll(async () => {
    ctx = await createTestApp();

    const admin = await addUser("Zed");
    ctx.chain.admins.add(admin.wallet.address);
    adminAccess = (await login(ctx, admin.wallet)).access;

    const renter = await addUser("Renter");
    renterAccess = (await login(ctx, renter.wallet)).access;

    unregisteredAccess = (await login(ctx, createTestWallet())).access;

    // 이름 순서 검사용: 같은 이름 두 명, 다른 이름들
    await addUser("Chris");
    await addUser("Chris");
    await addUser("Adam");
    await addUser("Bella");
    await addUser("Dana");

    // 탈퇴 계정: 목록에서 빠져야 한다
    withdrawn = (await addUser("Ghost")).wallet;
    await ctx.users.withdraw(withdrawn.address);
  });

  beforeEach(() => {
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("관리자는 목록을 받는다. 탈퇴 계정은 빠지고 연락처 필드는 없다", async () => {
    const response = await list(adminAccess).expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");

    const names = response.body.items.map((item: { name: string }) => item.name);
    expect(names).toEqual(["Adam", "Bella", "Chris", "Chris", "Dana", "Renter", "Zed"]);
    expect(response.body).toMatchObject({ total: 7, page: 1, size: 20 });

    for (const item of response.body.items) {
      expect(Object.keys(item).toSorted()).toEqual(["department", "id", "name"]);
      expect(item.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    expect(JSON.stringify(response.body)).not.toContain(CONTACT);
    expect(JSON.stringify(response.body)).not.toContain("Ghost");
  });

  test("같은 이름이면 id 오름차순으로 순서를 고정한다", async () => {
    const response = await list(adminAccess).expect(200);
    const chris = response.body.items.filter((item: { name: string }) => item.name === "Chris");
    expect(chris.map((item: { id: string }) => item.id)).toEqual(
      chris.map((item: { id: string }) => item.id).toSorted(),
    );
    // 두 번 불러도 같은 순서다
    const again = await list(adminAccess).expect(200);
    expect(again.body.items).toEqual(response.body.items);
  });

  test("page·size로 나눈다. 기본값은 page 1, size 20이고 total은 전체 수다", async () => {
    const full = (await list(adminAccess, "?size=100").expect(200)).body.items;

    const second = await list(adminAccess, "?page=2&size=3").expect(200);
    expect(second.body).toEqual({
      items: full.slice(3, 6),
      total: 7,
      page: 2,
      size: 3,
    });

    const last = await list(adminAccess, "?page=3&size=3").expect(200);
    expect(last.body.items).toEqual(full.slice(6));

    const beyond = await list(adminAccess, "?page=9&size=3").expect(200);
    expect(beyond.body).toEqual({ items: [], total: 7, page: 9, size: 3 });
  });

  test("page·size가 규칙을 벗어나면 validation-failed(400)", async () => {
    for (const query of [
      "?page=0",
      "?page=abc",
      "?page=1e300",
      "?page=1000000001",
      "?size=0",
      "?size=101",
      "?size=1.5",
    ]) {
      const response = await list(adminAccess, query).expect(400);
      expect(response.body.code, query).toBe("validation-failed");
    }
  });

  test("대여자는 admin-required(403)", async () => {
    const response = await list(renterAccess).expect(403);
    expect(response.body).toMatchObject({ code: "admin-required", instance: "/api/users" });
  });

  test("가입 전 사용자는 not-registered(403), 쿠키가 없으면 unauthenticated(401)", async () => {
    const unregistered = await list(unregisteredAccess).expect(403);
    expect(unregistered.body.code).toBe("not-registered");

    const anonymous = await request(ctx.server).get("/api/users").expect(401);
    expect(anonymous.body.code).toBe("unauthenticated");
  });

  test("노드를 읽지 못하면 chain-unavailable(503)", async () => {
    ctx.chain.unavailable = true;
    const response = await list(adminAccess).expect(503);
    expect(response.body.code).toBe("chain-unavailable");
  });
});
