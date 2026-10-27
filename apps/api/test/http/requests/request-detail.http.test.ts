// 신청 상세·발급 입력 경로(7.3·7.5·7.7절).
import type { LowercaseAddress } from "@erbdi/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

interface Member {
  readonly wallet: TestWallet;
  readonly access: string;
  readonly userId: string;
}

/** 컨트랙트에 수령 전 승인 배지를 둔다. */
function issueBadge(ctx: TestApp, requestId: string, renter: LowercaseAddress): void {
  ctx.chain.badges.set("21", { requestId, equipmentId: "1", renter, status: 1 });
}

describe("신청 상세·발급 입력 경로", () => {
  let ctx: TestApp;
  let admin: Member;
  let owner: Member;
  let other: Member;
  let requestId: string;

  async function signIn(name: string): Promise<Member> {
    const wallet = createTestWallet();
    const user = await ctx.users.create(
      {
        name,
        department: `${name} 부서`,
        contact: "010-2222-3333",
        walletAddress: wallet.address,
      },
      testSession(),
    );
    if (user === null) {
      throw new Error("시험 사용자를 만들지 못했다");
    }
    ctx.requests.users.set(user.id, {
      id: user.id,
      name: user.name,
      department: user.department,
      contact: user.contact,
      walletAddress: user.walletAddress,
    });
    return { wallet, access: (await login(ctx, wallet)).access, userId: user.id };
  }

  const get = (path: string, access?: string) => {
    const pending = request(ctx.server).get(path);
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    ctx.requests.equipment.set("1", "노트북");
    admin = await signIn("관리자");
    owner = await signIn("신청자");
    other = await signIn("다른 사람");
    ctx.chain.admins.add(admin.wallet.address);
    const id = await ctx.requests.create({
      userId: owner.userId,
      equipmentId: "1",
      reason: "촬영 실습",
    });
    if (id === null) {
      throw new Error("시험 신청을 만들지 못했다");
    }
    requestId = id;
  });

  beforeEach(() => {
    ctx.chain.admins.add(admin.wallet.address);
    ctx.chain.unavailable = false;
    ctx.chain.badges.clear();
    ctx.badges.badges.clear();
    ctx.badges.events.length = 0;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("발급 입력 (GET /requests/{id}/issue-input)", () => {
    test("신청·장비 식별자와 대여자 주소를 돌려준다", async () => {
      const response = await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(
        200,
      );
      expect(response.body).toEqual({
        requestId,
        equipmentId: "1",
        renter: owner.wallet.address,
      });
    });

    test("자기 신청도 입력값을 받는다(관리자가 본인 신청에 발급할 수 있다)", async () => {
      const selfId = await ctx.requests.create({
        userId: admin.userId,
        equipmentId: "1",
        reason: "관리자 신청",
      });
      if (selfId === null) {
        throw new Error("시험 신청을 만들지 못했다");
      }
      const response = await get(`/api/requests/${selfId}/issue-input`, admin.access).expect(200);
      expect(response.body).toEqual({
        requestId: selfId,
        equipmentId: "1",
        renter: admin.wallet.address,
      });
    });

    test("사전 확인 순서: 신청 배지 → 장비 유효 대여권", async () => {
      // 신청에 배지가 있으면 장비 유효 대여권보다 먼저다.
      ctx.chain.badges.set("12", {
        requestId,
        equipmentId: "1",
        renter: owner.wallet.address,
        status: 2,
      });
      expect(
        (await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(409)).body.code,
      ).toBe("request-already-issued");
      ctx.chain.badges.delete("12");

      // 장비에 유효 대여권이 있으면 equipment-badge-active다.
      ctx.chain.badges.set("13", {
        requestId: "999",
        equipmentId: "1",
        renter: other.wallet.address,
        status: 1,
      });
      const response = await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(
        409,
      );
      expect(response.body.code).toBe("equipment-badge-active");
      ctx.chain.badges.delete("13");
    });

    test("사용 중지 장비의 신청은 equipment-suspended(409). 신청 배지 확인 뒤, 유효 대여권 확인 전이다", async () => {
      ctx.requests.suspendedEquipment.add("1");
      try {
        // 장비에 유효 대여권이 있어도 사용 중지를 먼저 본다.
        ctx.chain.badges.set("13", {
          requestId: "999",
          equipmentId: "1",
          renter: other.wallet.address,
          status: 1,
        });
        const response = await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(
          409,
        );
        expect(response.headers["content-type"]).toContain("application/problem+json");
        expect(response.body).toMatchObject({ status: 409, code: "equipment-suspended" });
        ctx.chain.badges.delete("13");

        // 신청에 배지가 있으면 request-already-issued가 먼저다.
        ctx.chain.badges.set("12", {
          requestId,
          equipmentId: "1",
          renter: owner.wallet.address,
          status: 2,
        });
        expect(
          (await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(409)).body.code,
        ).toBe("request-already-issued");
      } finally {
        ctx.requests.suspendedEquipment.delete("1");
      }
      // 재개하면 다시 입력값을 받는다.
      ctx.chain.badges.clear();
      await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(200);
    });

    test("없는 신청·형식 오류는 not-found(404)", async () => {
      expect((await get("/api/requests/999/issue-input", admin.access).expect(404)).body.code).toBe(
        "not-found",
      );
      expect((await get("/api/requests/abc/issue-input", admin.access).expect(404)).body.code).toBe(
        "not-found",
      );
    });

    test("관리자만 부른다. 노드를 읽지 못하면 chain-unavailable(503)", async () => {
      expect(
        (await get(`/api/requests/${requestId}/issue-input`, owner.access).expect(403)).body.code,
      ).toBe("admin-required");
      ctx.chain.unavailable = true;
      expect(
        (await get(`/api/requests/${requestId}/issue-input`, admin.access).expect(503)).body.code,
      ).toBe("chain-unavailable");
    });
  });

  describe("신청 상세 (GET /requests/{id})", () => {
    test("배지가 없으면 상태 REQUESTED·badge null·빈 이력이다", async () => {
      const response = await get(`/api/requests/${requestId}`, owner.access).expect(200);
      expect(response.body).toEqual({
        id: requestId,
        equipment: { id: "1", name: "노트북" },
        reason: "촬영 실습",
        requester: {
          name: "신청자",
          department: "신청자 부서",
          contact: "010-2222-3333",
          address: owner.wallet.address,
        },
        status: "REQUESTED",
        pending: false,
        badge: null,
        history: [],
      });
    });

    test("관리자는 상태·배지·이력을 본다. 본인도 본다", async () => {
      issueBadge(ctx, requestId, owner.wallet.address);
      ctx.badges.badges.set("21", {
        id: "21",
        requestId,
        equipmentId: "1",
        borrowerAddress: owner.wallet.address,
        status: "ISSUED",
        issuedAt: new Date("2026-10-14T00:00:00.000Z"),
        receivedAt: null,
        returnedAt: null,
        issuerAddress: admin.wallet.address,
      });
      ctx.badges.events.push({
        txHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
        logIndex: 2,
        eventType: "ISSUED",
        badgeId: "21",
        signerAddress: admin.wallet.address,
        blockNumber: 5,
        blockTime: new Date("2026-10-14T00:00:00.000Z"),
      });

      for (const member of [admin, owner]) {
        const response = await get(`/api/requests/${requestId}`, member.access).expect(200);
        expect(response.body).toMatchObject({
          status: "ISSUED",
          pending: false,
          badge: { id: "21", status: "ISSUED", mismatch: false, mismatchReasons: [] },
        });
        expect(response.body.history).toHaveLength(1);
        expect(response.body.history[0]).toMatchObject({
          badgeId: "21",
          type: "ISSUED",
          signer: admin.wallet.address,
        });
      }
    });

    test("상태는 사본 기준이고, 컨트랙트와 다르면 처리 중이며 컨트랙트 값은 badge에 있다", async () => {
      issueBadge(ctx, requestId, owner.wallet.address);
      // 사본이 없으면 목록과 같이 신청 상태이고 처리 중이다.
      const missing = await get(`/api/requests/${requestId}`, owner.access).expect(200);
      expect(missing.body).toMatchObject({
        status: "REQUESTED",
        pending: true,
        badge: { status: "ISSUED" },
      });

      // 컨트랙트에 배지가 없는데 사본이 있어도 처리 중이다.
      ctx.badges.badges.set("22", {
        id: "22",
        requestId,
        equipmentId: "1",
        borrowerAddress: owner.wallet.address,
        status: "RENTED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      ctx.chain.badges.clear();
      const stale = await get(`/api/requests/${requestId}`, owner.access).expect(200);
      expect(stale.body).toMatchObject({ status: "RENTED", pending: true, badge: null });
    });

    test("같은 배지·같은 상태라도 사본의 신청·장비·대여자가 다르면 처리 중이다", async () => {
      issueBadge(ctx, requestId, owner.wallet.address);
      const matching = {
        id: "21",
        requestId,
        equipmentId: "1",
        borrowerAddress: owner.wallet.address,
        status: "ISSUED" as const,
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      };
      ctx.badges.badges.set("21", matching);
      expect(
        (await get(`/api/requests/${requestId}`, owner.access).expect(200)).body,
      ).toMatchObject({ status: "ISSUED", pending: false });

      // 사본의 신청이 다르면 이 신청의 사본이 없으므로 상태는 REQUESTED다.
      for (const [diff, status] of [
        [{ requestId: "999" }, "REQUESTED"],
        [{ equipmentId: "2" }, "ISSUED"],
        [{ borrowerAddress: other.wallet.address }, "ISSUED"],
        [{ status: "RENTED" as const }, "RENTED"],
      ] as const) {
        ctx.badges.badges.set("21", { ...matching, ...diff });
        const response = await get(`/api/requests/${requestId}`, owner.access).expect(200);
        expect(response.body).toMatchObject({ status, pending: true, badge: { status: "ISSUED" } });
      }
    });

    test("배지 값이 신청과 다르면 불일치 사유 배열로 보인다", async () => {
      ctx.chain.badges.set("23", {
        requestId,
        equipmentId: "2",
        renter: other.wallet.address,
        status: 1,
      });
      const response = await get(`/api/requests/${requestId}`, admin.access).expect(200);
      expect(response.body.badge).toMatchObject({
        mismatch: true,
        mismatchReasons: ["equipment", "renter"],
      });
    });

    test("관리자가 아니고 대여자가 본인이 아니면 history는 빈 배열이다", async () => {
      ctx.chain.badges.set("24", {
        requestId,
        equipmentId: "1",
        renter: other.wallet.address,
        status: 1,
      });
      ctx.badges.events.push({
        txHash: "0x6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
        logIndex: 2,
        eventType: "ISSUED",
        badgeId: "24",
        signerAddress: admin.wallet.address,
        blockNumber: 6,
        blockTime: new Date("2026-10-14T00:00:00.000Z"),
      });
      const response = await get(`/api/requests/${requestId}`, owner.access).expect(200);
      expect(response.body.badge.mismatch).toBe(true);
      expect(response.body.history).toEqual([]);
    });

    test("남의 신청도 없는 신청과 같은 not-found(404)다. 노드 장애 때도 같다", async () => {
      expect((await get(`/api/requests/${requestId}`, other.access).expect(404)).body.code).toBe(
        "not-found",
      );
      expect((await get("/api/requests/999", admin.access).expect(404)).body.code).toBe(
        "not-found",
      );
      expect((await get("/api/requests/abc", owner.access).expect(404)).body.code).toBe(
        "not-found",
      );

      ctx.chain.unavailable = true;
      expect((await get(`/api/requests/${requestId}`, other.access).expect(503)).body.code).toBe(
        "chain-unavailable",
      );
      expect((await get("/api/requests/999", admin.access).expect(503)).body.code).toBe(
        "chain-unavailable",
      );
    });
  });
});
