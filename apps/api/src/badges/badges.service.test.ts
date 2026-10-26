// 반영 대기 판단(7.6절). 확인 완료 블록 뒤 로그 중 badge_event에 없는 것으로 판단한다.
import { randomUUID } from "node:crypto";
import type { LowercaseHash } from "@erbdi/shared";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, TEST_CONFIG, type TestApp } from "../testing/test-app.ts";
import { BadgesService } from "./badges.service.ts";

const HASH_A = "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8" as LowercaseHash;

describe("BadgesService.overview", () => {
  let ctx: TestApp;
  let service: BadgesService;

  beforeAll(async () => {
    ctx = await createTestApp();
    service = new BadgesService(ctx.badges, ctx.chain, TEST_CONFIG);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  function resetFakes(): void {
    ctx.chain.unavailable = false;
    ctx.chain.badges.clear();
    ctx.chain.presetLogs = [];
    ctx.chain.latestBlock = 0n;
    ctx.chain.blockHashes.clear();
    ctx.badges.badges.clear();
    ctx.badges.events.length = 0;
    ctx.badges.syncState = null;
  }

  test("로그가 없으면 반영 대기가 없다", async () => {
    resetFakes();
    expect(await service.overview()).toEqual({
      reset: false,
      equipmentIds: new Set(),
      requestIds: new Set(),
      equipmentIdsByRenter: new Map(),
    });
  });

  test("수집된 로그는 반영 대기가 아니다", async () => {
    resetFakes();
    ctx.chain.latestBlock = 8n;
    ctx.chain.presetLogs = [
      {
        txHash: HASH_A,
        logIndex: 2,
        blockNumber: 8,
        kind: "issued",
        badgeId: "5",
        requestId: "3",
        equipmentId: "1",
        renter: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      },
    ];
    ctx.badges.events.push({
      txHash: HASH_A,
      logIndex: 2,
      eventType: "ISSUED",
      badgeId: "5",
      signerAddress: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      blockNumber: 8,
      blockTime: new Date(),
    });
    expect(await service.overview()).toEqual({
      reset: false,
      equipmentIds: new Set(),
      requestIds: new Set(),
      equipmentIdsByRenter: new Map(),
    });
  });

  test("수집되지 않은 발급 로그는 신청·장비를 걸고, 수령 로그는 사본에서 찾는다", async () => {
    resetFakes();
    ctx.chain.latestBlock = 9n;
    ctx.chain.presetLogs = [
      {
        txHash: HASH_A,
        logIndex: 2,
        blockNumber: 9,
        kind: "issued",
        badgeId: "6",
        requestId: "3",
        equipmentId: "1",
        renter: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      },
      {
        txHash: HASH_A,
        logIndex: 0,
        blockNumber: 9,
        kind: "ignored",
        badgeId: null,
        requestId: null,
        equipmentId: null,
        renter: null,
      },
    ];
    ctx.badges.badges.set("7", {
      id: "7",
      requestId: "4",
      equipmentId: "2",
      borrowerAddress: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
      status: "ISSUED",
      issuedAt: null,
      receivedAt: null,
      returnedAt: null,
      issuerAddress: null,
    });
    ctx.chain.presetLogs.push({
      txHash: HASH_A,
      logIndex: 5,
      blockNumber: 9,
      kind: "received",
      badgeId: "7",
      requestId: null,
      equipmentId: null,
      renter: null,
    });
    const overview = await service.overview();
    expect(overview.reset).toBe(false);
    expect(overview.requestIds).toEqual(new Set(["3", "4"]));
    expect(overview.equipmentIds).toEqual(new Set(["1", "2"]));
    // 발급 로그는 로그의 대여자, 수령 로그는 사본의 대여자로 묶는다.
    expect(overview.equipmentIdsByRenter).toEqual(
      new Map([
        ["0x70997970c51812dc3a010c7d01b50e0d17dc79c8", new Set(["1"])],
        ["0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc", new Set(["2"])],
      ]),
    );
  });

  test("사본에 없는 배지의 수령 로그는 컨트랙트에서 찾는다", async () => {
    resetFakes();
    ctx.chain.latestBlock = 9n;
    ctx.chain.badges.set("8", {
      requestId: "9",
      equipmentId: "3",
      renter: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      status: 1,
    });
    ctx.chain.presetLogs = [
      {
        txHash: HASH_A,
        logIndex: 1,
        blockNumber: 9,
        kind: "returned",
        badgeId: "8",
        requestId: null,
        equipmentId: null,
        renter: null,
      },
    ];
    const overview = await service.overview();
    expect(overview.requestIds).toEqual(new Set(["9"]));
    expect(overview.equipmentIds).toEqual(new Set(["3"]));
    expect(overview.equipmentIdsByRenter).toEqual(
      new Map([["0x70997970c51812dc3a010c7d01b50e0d17dc79c8", new Set(["3"])]]),
    );
  });

  test("저장 블록 해시가 노드와 다르면 초기화 미반영이다", async () => {
    resetFakes();
    ctx.badges.syncState = {
      chainId: 31337,
      contractAddress: TEST_CONFIG.contractAddress,
      checkedBlockNumber: 4,
      checkedBlockHash: HASH_A,
      lastAppliedBlockNumber: 4,
      lastAppliedBlockHash: HASH_A,
      runToken: randomUUID(),
    };
    ctx.chain.latestBlock = 4n;
    ctx.chain.blockHashes.set(
      "4",
      "0x6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
    );
    expect(await service.overview()).toMatchObject({ reset: true });
  });

  test("확인 완료 블록이 최신이면 로그를 읽지 않는다", async () => {
    resetFakes();
    ctx.badges.syncState = {
      chainId: 31337,
      contractAddress: TEST_CONFIG.contractAddress,
      checkedBlockNumber: 4,
      checkedBlockHash: HASH_A,
      lastAppliedBlockNumber: 4,
      lastAppliedBlockHash: HASH_A,
      runToken: randomUUID(),
    };
    ctx.chain.latestBlock = 4n;
    ctx.chain.blockHashes.set("4", HASH_A);
    // 확인 완료 블록이 최신이면 새 로그가 없어 반영 대기가 없다.
    expect(await service.overview()).toEqual({
      reset: false,
      equipmentIds: new Set(),
      requestIds: new Set(),
      equipmentIdsByRenter: new Map(),
    });
  });
});
