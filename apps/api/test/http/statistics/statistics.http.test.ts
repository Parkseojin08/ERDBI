// 통계 경로(7.7절). 요청 때 DB 사본을 집계한다.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

describe("통계 경로", () => {
  let ctx: TestApp;
  let adminAccess: string;
  let renterAccess: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    for (const [name, isAdmin] of [
      ["관리자", true],
      ["대여자", false],
    ] as const) {
      const wallet: TestWallet = createTestWallet();
      await ctx.users.create(
        { name, department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
        testSession(),
      );
      if (isAdmin) {
        ctx.chain.admins.add(wallet.address);
        adminAccess = (await login(ctx, wallet)).access;
      } else {
        renterAccess = (await login(ctx, wallet)).access;
      }
    }
    ctx.badges.equipment.set("1", "노트북").set("2", "카메라");
    ctx.badges.requestIds.add("1").add("2").add("3");
    const empty: {
      issuedAt: null;
      receivedAt: null;
      returnedAt: null;
      issuerAddress: null;
    } = { issuedAt: null, receivedAt: null, returnedAt: null, issuerAddress: null };
    ctx.badges.badges.set("11", {
      id: "11",
      requestId: "1",
      equipmentId: "1",
      borrowerAddress: "0x0000000000000000000000000000000000000001",
      status: "ISSUED",
      ...empty,
    });
    ctx.badges.badges.set("12", {
      id: "12",
      requestId: "2",
      equipmentId: "1",
      borrowerAddress: "0x0000000000000000000000000000000000000002",
      status: "RENTED",
      ...empty,
    });
  });

  beforeEach(() => {
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("장비별 발급 건수·대여 중 여부와 상태별 신청 건수를 보인다", async () => {
    const response = await request(ctx.server)
      .get("/api/statistics")
      .set("Cookie", cookieHeader({ erbdi_access: adminAccess }))
      .expect(200);
    expect(response.body).toEqual({
      equipment: [
        { equipmentId: "2", equipmentName: "카메라", issuedCount: 0, rented: false },
        { equipmentId: "1", equipmentName: "노트북", issuedCount: 2, rented: true },
      ],
      requests: { REQUESTED: 1, ISSUED: 1, RENTED: 1, RETURNED: 0 },
      syncPending: false,
    });
  });

  const get = () =>
    request(ctx.server)
      .get("/api/statistics")
      .set("Cookie", cookieHeader({ erbdi_access: adminAccess }))
      .expect(200);

  test("반영 대기 이벤트가 있으면 syncPending이 true, 없으면 false", async () => {
    try {
      ctx.chain.presetLogs = [
        {
          txHash: `0x${"a".repeat(64)}`,
          logIndex: 0,
          blockNumber: 1,
          kind: "issued",
          badgeId: "13",
          requestId: "3",
          equipmentId: "2",
          renter: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
        },
      ];
      ctx.chain.latestBlock = 1n;
      expect((await get()).body.syncPending).toBe(true);
    } finally {
      ctx.chain.presetLogs = [];
    }
    expect((await get()).body.syncPending).toBe(false);
  });

  test("관리자만 본다. 노드를 읽지 못하면 chain-unavailable", async () => {
    const forbidden = await request(ctx.server)
      .get("/api/statistics")
      .set("Cookie", cookieHeader({ erbdi_access: renterAccess }))
      .expect(403);
    expect(forbidden.body.code).toBe("admin-required");

    ctx.chain.unavailable = true;
    const down = await request(ctx.server)
      .get("/api/statistics")
      .set("Cookie", cookieHeader({ erbdi_access: adminAccess }))
      .expect(503);
    expect(down.body.code).toBe("chain-unavailable");
  });
});
