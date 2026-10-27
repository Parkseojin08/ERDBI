// 트랜잭션 판정 경로(7.2절): 조건 6개가 결과 4가지로 나뉜다.
import type { LowercaseHash } from "@erbdi/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { BadgeLogEntry } from "../../../src/infra/chain/chain.service.ts";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const HASH: LowercaseHash = `0x${"a1".repeat(32)}`;
const OTHER: LowercaseHash = `0x${"b2".repeat(32)}`;

function issuedLog(txHash: LowercaseHash): BadgeLogEntry {
  return {
    txHash,
    logIndex: 2,
    blockNumber: 10,
    kind: "issued",
    badgeId: "7",
    requestId: "3",
    equipmentId: "1",
    renter: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  };
}

describe("트랜잭션 판정 경로", () => {
  let ctx: TestApp;
  let access: string;

  const judge = (hash: string, token?: string) => {
    const pending = request(ctx.server).get(`/api/transactions/${hash}`);
    return token === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: token }));
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const wallet = createTestWallet();
    await ctx.users.create(
      {
        name: "대여자",
        department: "부서",
        contact: "010-1234-5678",
        walletAddress: wallet.address,
      },
      testSession(),
    );
    access = (await login(ctx, wallet)).access;
  });

  beforeEach(() => {
    ctx.chain.unavailable = false;
    ctx.chain.transactions.clear();
    ctx.chain.receipts.clear();
    ctx.chain.presetLogs = [];
    ctx.badges.events.length = 0;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("노드에 트랜잭션이 없으면 unrelated(대상 아님)", async () => {
    const response = await judge(HASH, access).expect(200);
    expect(response.body).toEqual({ hash: HASH, result: "unrelated" });
  });

  test("영수증이 없으면 pending(처리 중)", async () => {
    ctx.chain.transactions.set(HASH, { mined: false });
    const response = await judge(HASH, access).expect(200);
    expect(response.body).toEqual({ hash: HASH, result: "pending" });
  });

  test("영수증 실패면 failed(실패). 이유를 넣지 않는다", async () => {
    ctx.chain.transactions.set(HASH, { mined: true });
    ctx.chain.receipts.set(HASH, { status: "reverted", logs: [] });
    const response = await judge(HASH, access).expect(200);
    expect(response.body).toEqual({ hash: HASH, result: "failed" });
  });

  test("영수증 성공인데 발급·수령·반납 로그가 없으면 unrelated", async () => {
    ctx.chain.transactions.set(HASH, { mined: true });
    ctx.chain.receipts.set(HASH, { status: "success", logs: [] });
    await judge(HASH, access).expect(200, { hash: HASH, result: "unrelated" });

    // 다른 로그만 있어도 대상 아님이다.
    ctx.chain.receipts.set(OTHER, {
      status: "success",
      logs: [
        { ...issuedLog(OTHER), kind: "ignored", badgeId: null, requestId: null, equipmentId: null },
      ],
    });
    ctx.chain.transactions.set(OTHER, { mined: true });
    await judge(OTHER, access).expect(200, { hash: OTHER, result: "unrelated" });
  });

  test("영수증 성공·발급 로그 있음: badge_event에 없으면 pending, 있으면 confirmed", async () => {
    ctx.chain.transactions.set(HASH, { mined: true });
    ctx.chain.receipts.set(HASH, { status: "success", logs: [issuedLog(HASH)] });
    await judge(HASH, access).expect(200, { hash: HASH, result: "pending" });

    ctx.badges.events.push({
      txHash: HASH,
      logIndex: 2,
      eventType: "ISSUED",
      badgeId: "7",
      signerAddress: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      blockNumber: 10,
      blockTime: new Date("2026-10-14T00:00:00.000Z"),
    });
    await judge(HASH, access).expect(200, { hash: HASH, result: "confirmed" });
  });

  test("대문자 해시도 소문자로 바꿔 조회하고 응답은 소문자다", async () => {
    ctx.chain.transactions.set(HASH, { mined: false });
    const response = await judge(HASH.toUpperCase(), access).expect(200);
    expect(response.body).toEqual({ hash: HASH, result: "pending" });
  });

  test("해시 형식이 아니면 not-found(404)", async () => {
    for (const bad of ["abc", "0x123", `0x${"g".repeat(64)}`]) {
      expect((await judge(bad, access).expect(404)).body.code).toBe("not-found");
    }
  });

  test("판정 중에 난 TypeError는 not-found로 숨기지 않고 internal-error(500)다", async () => {
    const spy = vi
      .spyOn(ctx.chain, "transactionOf")
      .mockRejectedValueOnce(new TypeError("내부 결함 시험"));
    try {
      const response = await judge(HASH, access).expect(500);
      expect(response.body).toMatchObject({ code: "internal-error", status: 500 });
      expect(JSON.stringify(response.body)).not.toContain("내부 결함 시험");
    } finally {
      spy.mockRestore();
    }
  });

  test("노드를 읽지 못하면 chain-unavailable(503)", async () => {
    ctx.chain.unavailable = true;
    expect((await judge(HASH, access).expect(503)).body.code).toBe("chain-unavailable");
  });

  test("로그인·가입을 확인한다", async () => {
    expect((await judge(HASH).expect(401)).body.code).toBe("unauthenticated");
    const { access: fresh } = await login(ctx, createTestWallet());
    expect((await judge(HASH, fresh).expect(403)).body.code).toBe("not-registered");
  });
});
