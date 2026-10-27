// 장비 사용 중지·재개 경로(원본에 없는 기능, 사용자 결정 2026-10-21): POST /api/equipment/{id}/suspend·resume.
// 관리자만 부르고(컨트랙트 isAdmin), 유효 대여권이 있는 장비는 중지하지 못한다. 중지 장비는 대여 불가로 보인다.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

describe("장비 사용 중지·재개 경로", () => {
  let ctx: TestApp;
  let admin: string;
  let renter: string;
  let adminWallet: TestWallet;
  let renterWallet: TestWallet;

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

  const post = (path: string, access?: string, origin: string | null = ctx.config.webOrigin) => {
    const pending = request(ctx.server).post(`/api/equipment${path}`);
    if (origin !== null) {
      pending.set("Origin", origin);
    }
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  const get = (path: string, access: string) =>
    request(ctx.server)
      .get(`/api/equipment${path}`)
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  async function register(name: string): Promise<string> {
    const response = await post("", admin).field("name", name).expect(201);
    return String(response.body.id);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    [adminWallet, admin] = await signIn("관리자", true);
    [renterWallet, renter] = await signIn("대여자", false);
  });

  beforeEach(() => {
    ctx.chain.admins.add(adminWallet.address);
    ctx.chain.unavailable = false;
    ctx.chain.badges.clear();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("권한·입력", () => {
    test("로그인하지 않으면 unauthenticated(401)", async () => {
      const id = await register("권한 장비");
      for (const action of ["suspend", "resume"]) {
        expect((await post(`/${id}/${action}`).expect(401)).body.code).toBe("unauthenticated");
      }
    });

    test("대여자는 admin-required(403)이고 상태를 바꾸지 않는다", async () => {
      const id = await register("대여자 시도 장비");
      for (const action of ["suspend", "resume"]) {
        const response = await post(`/${id}/${action}`, renter).expect(403);
        expect(response.headers["content-type"]).toContain("application/problem+json");
        expect(response.body).toMatchObject({ status: 403, code: "admin-required" });
      }
      expect((await ctx.equipment.findById(id))?.suspended).toBe(false);
    });

    test("관리자 해제 직후 같은 토큰은 admin-required(403)", async () => {
      const id = await register("해제 장비");
      ctx.chain.admins.delete(adminWallet.address);

      expect((await post(`/${id}/suspend`, admin).expect(403)).body.code).toBe("admin-required");
      expect((await ctx.equipment.findById(id))?.suspended).toBe(false);
    });

    test("Origin이 없거나 다르면 origin-not-allowed(403)", async () => {
      const id = await register("출처 장비");
      for (const origin of [null, "http://127.0.0.1:5173"]) {
        const response = await post(`/${id}/suspend`, admin, origin).expect(403);
        expect(response.body.code).toBe("origin-not-allowed");
      }
      expect((await ctx.equipment.findById(id))?.suspended).toBe(false);
    });

    test("없는 장비·형식 오류는 not-found(404)", async () => {
      for (const path of ["/999/suspend", "/999/resume", "/abc/suspend", "/0/resume"]) {
        expect((await post(path, admin).expect(404)).body.code).toBe("not-found");
      }
    });
  });

  describe("중지·재개", () => {
    test("중지하면 200과 Equipment(suspended: true)를 돌려주고 no-store다", async () => {
      const id = await register("중지 장비");

      const response = await post(`/${id}/suspend`, admin).expect(200);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        id,
        name: "중지 장비",
        hasPhoto: false,
        categoryId: null,
        categoryName: null,
        suspended: true,
      });
    });

    test("이미 중지된 장비를 다시 중지해도 200이다", async () => {
      const id = await register("두 번 중지 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      expect((await post(`/${id}/suspend`, admin).expect(200)).body.suspended).toBe(true);
    });

    test("재개하면 suspended: false다. 중지되지 않은 장비의 재개도 200이다", async () => {
      const id = await register("재개 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      expect((await post(`/${id}/resume`, admin).expect(200)).body.suspended).toBe(false);
      expect((await post(`/${id}/resume`, admin).expect(200)).body.suspended).toBe(false);
    });

    test("컨트랙트에 유효 대여권(수령 전 승인·대여 중)이 있으면 equipment-badge-active(409)", async () => {
      const id = await register("대여 중 장비");
      for (const status of [1, 2]) {
        ctx.chain.badges.set("31", {
          requestId: "1",
          equipmentId: id,
          renter: renterWallet.address,
          status,
        });
        const response = await post(`/${id}/suspend`, admin).expect(409);
        expect(response.headers["content-type"]).toContain("application/problem+json");
        expect(response.body).toMatchObject({ status: 409, code: "equipment-badge-active" });
      }
      expect((await ctx.equipment.findById(id))?.suspended).toBe(false);

      // 반납되면 중지할 수 있다.
      ctx.chain.badges.set("31", {
        requestId: "1",
        equipmentId: id,
        renter: renterWallet.address,
        status: 3,
      });
      expect((await post(`/${id}/suspend`, admin).expect(200)).body.suspended).toBe(true);
    });

    test("노드를 읽지 못하면 chain-unavailable(503)이고 중지하지 않는다", async () => {
      const id = await register("노드 장애 장비");
      ctx.chain.unavailable = true;

      expect((await post(`/${id}/suspend`, admin).expect(503)).body.code).toBe("chain-unavailable");
      ctx.chain.unavailable = false;
      expect((await ctx.equipment.findById(id))?.suspended).toBe(false);
    });
  });

  describe("중지 장비의 조회", () => {
    test("대여자 목록: 중지 장비가 남고 available: false만 있다(suspended 키 없음)", async () => {
      const id = await register("목록 중지 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      const page = await get("?size=100", renter).expect(200);
      const item = page.body.items.find((row: { id: string }) => row.id === id);
      expect(item).toMatchObject({ id, available: false });
      for (const row of page.body.items) {
        expect(row).not.toHaveProperty("suspended");
      }
    });

    test("관리자 목록: 행마다 suspended가 있고 중지 장비는 true, available: false다", async () => {
      const id = await register("관리자 목록 중지 장비");
      const other = await register("관리자 목록 사용 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      const page = await get("?size=100", admin).expect(200);
      const find = (target: string) =>
        page.body.items.find((row: { id: string }) => row.id === target);
      expect(find(id)).toMatchObject({ suspended: true, available: false });
      expect(find(other)).toMatchObject({ suspended: false, available: true });
      for (const row of page.body.items) {
        expect(typeof row.suspended).toBe("boolean");
      }
    });

    test("대여자 상세: available: false만 있고 suspended·holder 키가 없다", async () => {
      const id = await register("상세 중지 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      const detail = await get(`/${id}`, renter).expect(200);
      expect(detail.body).toMatchObject({ id, available: false });
      expect(detail.body).not.toHaveProperty("suspended");
      expect(detail.body).not.toHaveProperty("holder");
    });

    test("관리자 상세: suspended: true, available: false, holder: null이다", async () => {
      const id = await register("관리자 상세 중지 장비");
      await post(`/${id}/suspend`, admin).expect(200);

      const adminDetail = await get(`/${id}`, admin).expect(200);
      expect(adminDetail.body).toMatchObject({ suspended: true, available: false, holder: null });
    });

    test("관리자 해제 직후 같은 토큰의 목록·상세에는 suspended가 없다", async () => {
      const id = await register("해제 조회 장비");
      ctx.chain.admins.delete(adminWallet.address);

      expect((await get(`/${id}`, admin).expect(200)).body).not.toHaveProperty("suspended");
      const page = await get("?size=100", admin).expect(200);
      expect(page.body.items[0]).not.toHaveProperty("suspended");
    });

    test("재개하면 다시 대여 가능으로 보인다", async () => {
      const id = await register("재개 조회 장비");
      await post(`/${id}/suspend`, admin).expect(200);
      await post(`/${id}/resume`, admin).expect(200);

      expect((await get(`/${id}`, renter).expect(200)).body).toMatchObject({ available: true });
      expect((await get(`/${id}`, admin).expect(200)).body).toMatchObject({
        suspended: false,
        available: true,
      });
    });

    test("대여자의 신청은 409 equipment-unavailable이고 본문에 중지가 드러나지 않는다", async () => {
      const id = await register("신청 중지 장비");
      await post(`/${id}/suspend`, admin).expect(200);
      ctx.requests.equipment.set(id, "신청 중지 장비");
      ctx.requests.suspendedEquipment.add(id);

      const response = await request(ctx.server)
        .post("/api/requests")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookieHeader({ erbdi_access: renter }))
        .send({ equipmentId: id, reason: "사유" })
        .expect(409);
      expect(response.body).toMatchObject({ status: 409, code: "equipment-unavailable" });
      expect(JSON.stringify(response.body)).not.toMatch(/suspend|중지/i);
    });
  });
});
