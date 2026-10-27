// 6단계 완료 조건(API 담당)을 실제 PostgreSQL·Hardhat 노드에 붙은 앱으로 확인한다.
// 조건 1~9번. 10·11·13번은 수집기를 멈춰야 해서 stage6-check 절차·사람 확인로 둔다.
// 전제: npm run db:migrate, npm run node, npm run contract:deploy, 수집기 정지.
// badge·badge_event·sync_state에 행이 있으면 시작을 거부한다(collector 통합 테스트 가드와 같은 이유).
// 시험 데이터(badge 계열 포함)는 시험 안에서 직접 넣고 끝에 지운다. users 1·3번 행은 건드리지 않는다.
// 체인은 beforeAll에서 evm_snapshot으로 저장하고 afterAll에서 evm_revert로 되돌린다.
// 남겨 두면 sync_state가 빈 다음 실행에서 반영 대기 판정이 0번 블록부터 이 실행의 로그를 읽어
// 처리 중으로 본다(BadgesService.overview).
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { erbdiBadgeAbi } from "@erbdi/contracts";
import type { LowercaseAddress } from "@erbdi/shared";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Pool } from "pg";
import { createPublicClient, createWalletClient, encodeFunctionData, http } from "viem";
import { hardhat } from "viem/chains";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createAppModule } from "../src/app/app.module.ts";
import { configureApp } from "../src/app/app.setup.ts";
import type { AppConfig } from "../src/config/config.ts";
import { ApiClient } from "./api-client.ts";
import {
  deleteUsers,
  hardhatAccount,
  loadTestConfig,
  randomAddress,
  revertChain,
  snapshotChain,
} from "./support.ts";

const SIGNUP = { name: "시험 사용자", department: "시험 부서", contact: "010-0000-0000" };

function prop(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null
    ? Object.getOwnPropertyDescriptor(body, name)?.value
    : undefined;
}

/** 본문이 객체이고 그 키를 가졌는지. */
function hasKey(body: unknown, name: string): boolean {
  return typeof body === "object" && body !== null && name in body;
}

describe("대여권 흐름 (PostgreSQL + Hardhat 노드)", () => {
  const config: AppConfig = loadTestConfig();
  const authority = hardhatAccount(0);
  // 1·3번은 다른 개발 데이터가 쓰므로 겹치지 않는 계정을 쓴다.
  const admin = hardhatAccount(11);
  const renter = hardhatAccount(12);
  const other = hardhatAccount(13);
  const wallets = [admin, renter, other];

  let app: NestExpressApplication;
  let baseUrl: string;
  let pool: Pool;
  const chain = { ...hardhat, id: config.chainId };
  const transport = http(config.rpcHttpUrl);
  const publicClient = createPublicClient({ chain, transport });
  const adminClient = createWalletClient({
    account: admin.account,
    chain,
    transport,
  });
  const renterClient = createWalletClient({
    account: renter.account,
    chain,
    transport,
  });

  let equipmentId = "";
  let requestId = "";
  let otherRequestId = "";
  let badgeId = "";
  let issueHash = "";
  let issueLogIndex = 0;
  let adminApi: ApiClient;
  let renterApi: ApiClient;
  let otherApi: ApiClient;
  /** 시작 전 체인 스냅샷과 그때의 블록 번호·11번 계정 관리자 여부(되돌린 뒤 대조한다). */
  let snapshotId: string | undefined;
  let blockBeforeRun = 0n;
  let adminBeforeRun = false;

  async function isAdminOnChain(address: LowercaseAddress): Promise<boolean> {
    return publicClient.readContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "isAdmin",
      args: [address],
    });
  }

  /** 실제 지갑(시험 키)으로 issueBadge를 보내 채굴까지 기다린다. */
  async function issue(request: string, equipment: string, renterAddress: LowercaseAddress) {
    const hash = await adminClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "issueBadge",
      args: [BigInt(request), BigInt(equipment), renterAddress],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      throw new Error(`발급 트랜잭션 실패: ${hash}`);
    }
    const badgeLogIndex = receipt.logs[receipt.logs.length - 1]?.logIndex;
    if (badgeLogIndex === undefined) {
      throw new Error("발급 영수증에 로그가 없다");
    }
    return { hash: hash.toLowerCase(), badgeLogIndex };
  }

  /**
   * 실패 트랜잭션은 노드의 잠금 해제 계정으로 eth_sendTransaction을 직접 보낸다
   * (contract:send-tx와 같은 경로. 가스를 지정하면 추정 단계를 건너뛰고 채굴된 뒤 revert한다).
   * 시험 코드라 허용된다. 서비스 코드는 이 방식을 쓰지 않는다.
   */
  async function sendFailingIssue(): Promise<string> {
    const data = encodeFunctionData({
      abi: erbdiBadgeAbi,
      functionName: "issueBadge",
      args: [BigInt(requestId), BigInt(equipmentId), renter.address],
    });
    const nonceBefore = await publicClient.getTransactionCount({
      address: admin.account.address,
      blockTag: "pending",
    });
    const blockBefore = await publicClient.getBlockNumber();
    const response = await fetch(config.rpcHttpUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_sendTransaction",
        params: [
          {
            from: admin.account.address,
            to: config.contractAddress,
            data,
            gas: "0x7530",
          },
        ],
      }),
    });
    const parsed: unknown = await response.json();
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "result" in parsed &&
      typeof parsed.result === "string"
    ) {
      return parsed.result.toLowerCase();
    }
    // revert 트랜잭션은 블록에 들어가고 오류를 돌려준다. 채굴이 비동기일 수 있어
    // 최신 블록을 다시 읽으며 nonce·보낸 계정으로 되찾는다.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const latest = await publicClient.getBlockNumber();
      for (let number = blockBefore + 1n; number <= latest; number += 1n) {
        const block = await publicClient.getBlock({
          blockNumber: number,
          includeTransactions: true,
        });
        for (const tx of block.transactions) {
          if (
            typeof tx !== "string" &&
            tx.nonce === nonceBefore &&
            tx.from.toLowerCase() === admin.account.address.toLowerCase()
          ) {
            return tx.hash.toLowerCase();
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("실패 트랜잭션의 해시를 찾지 못했다");
  }

  async function badgeOfRequest(request: string): Promise<string> {
    const id = await publicClient.readContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "badgeByRequest",
      args: [BigInt(request)],
    });
    return id.toString();
  }

  /** 수집기가 쓸 badge 행·이벤트 행을 시험 데이터로 직접 넣는다. */
  async function insertBadgeCopy(
    txHash: string,
    logIndex: number,
    status: "ISSUED" | "RENTED" | "RETURNED",
    eventType: "ISSUED" | "RECEIVED" | "RETURNED",
  ): Promise<void> {
    await pool.query(
      `INSERT INTO badge (id, request_id, equipment_id, borrower_address, status, issued_at, issuer_address)
       VALUES ($1, $2, $3, $4, $5, now(), $6)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
      [badgeId, requestId, equipmentId, renter.address, status, admin.address],
    );
    await pool.query(
      `INSERT INTO badge_event (tx_hash, log_index, event_type, badge_id, signer_address, block_number, block_time)
       VALUES ($1, $2, $3, $4, $5, 1, now())
       ON CONFLICT (tx_hash, log_index) DO NOTHING`,
      [
        txHash,
        logIndex,
        eventType,
        badgeId,
        eventType === "RECEIVED" ? renter.address : admin.address,
      ],
    );
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: config.databaseUrl });
    // 10번: 세 테이블에 행이 있으면 시작을 거부한다. 수집기가 돌고 있으면 먼저 종료한다.
    for (const table of ["badge", "badge_event", "sync_state"]) {
      const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
      if ((rows[0]?.n ?? 0) !== 0) {
        throw new Error(`${table}에 행이 있다. 수집기를 종료하고 지운 뒤 다시 실행한다.`);
      }
    }
    const existing = await pool.query("SELECT 1 FROM users WHERE wallet_address = ANY($1)", [
      wallets.map((wallet) => wallet.address),
    ]);
    if (existing.rowCount !== 0) {
      throw new Error("시험 계정(11·12·13번)이 이미 users에 있다. 지운 뒤 다시 실행한다.");
    }
    // 체인을 저장한다. 이 뒤의 관리자 등록·발급·수령·반납·실패·전송 트랜잭션은 afterAll에서 함께 되돌린다.
    blockBeforeRun = await publicClient.getBlockNumber({ cacheTime: 0 });
    adminBeforeRun = await isAdminOnChain(admin.address);
    snapshotId = await snapshotChain(config.rpcHttpUrl);
    // 11번 계정을 관리자로 등록한다. 이미 등록돼 있으면 그대로 둔다.
    const authorityClient = createWalletClient({ account: authority.account, chain, transport });
    if (!adminBeforeRun) {
      const registerHash = await authorityClient.writeContract({
        address: config.contractAddress,
        abi: erbdiBadgeAbi,
        functionName: "registerAdmin",
        args: [admin.account.address],
      });
      const registered = await publicClient.waitForTransactionReceipt({ hash: registerHash });
      if (registered.status !== "success") {
        throw new Error("11번 계정 관리자 등록 실패");
      }
    }

    app = await NestFactory.create<NestExpressApplication>(createAppModule(config), {
      logger: false,
    });
    configureApp(app);
    await app.listen(0, "127.0.0.1");
    const address: AddressInfo | string | null = app.getHttpServer().address();
    if (address === null || typeof address === "string") {
      throw new Error("포트를 열지 못했다");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
    adminApi = new ApiClient(baseUrl, config);
    renterApi = new ApiClient(baseUrl, config);
    otherApi = new ApiClient(baseUrl, config);
    for (const [client, wallet] of [
      [adminApi, admin],
      [renterApi, renter],
      [otherApi, other],
    ] as const) {
      await client.login(wallet);
      const signedUp = await client.post("/api/me", SIGNUP);
      if (signedUp.status !== 201) {
        throw new Error(`가입 실패: ${signedUp.status}`);
      }
    }
    const createdEquipment = await pool.query<{ id: string }>(
      "INSERT INTO equipment (name) VALUES ('통합시험 장비') RETURNING id::text AS id",
    );
    equipmentId = createdEquipment.rows[0]?.id ?? "";
    const requested = await renterApi.post("/api/requests", {
      equipmentId,
      reason: "통합시험 신청",
    });
    if (requested.status !== 201) {
      throw new Error(`신청 실패: ${requested.status}`);
    }
    requestId = String(prop(requested.body, "id"));
    const otherRequested = await otherApi.post("/api/requests", {
      equipmentId,
      reason: "다른 사람 신청",
    });
    otherRequestId = String(prop(otherRequested.body, "id"));
  });

  afterAll(async () => {
    // 만든 행을 지운다. 실패해도 지운다. users 1·3번 행은 건드리지 않는다.
    await pool
      .query("DELETE FROM badge_event WHERE badge_id = $1", [badgeId])
      .catch(() => undefined);
    await pool.query("DELETE FROM badge WHERE id = $1", [badgeId]).catch(() => undefined);
    await pool
      .query("DELETE FROM request WHERE id = ANY($1::bigint[])", [
        [requestId, otherRequestId].filter((id) => id !== ""),
      ])
      .catch(() => undefined);
    await pool.query("DELETE FROM equipment WHERE id = $1", [equipmentId]).catch(() => undefined);
    await deleteUsers(
      pool,
      wallets.map((wallet) => wallet.address),
    ).catch(() => undefined);
    await app?.close();
    try {
      await restoreChain();
    } finally {
      await pool.end();
    }
  });

  /** 체인을 시작 전 스냅샷으로 되돌리고, 블록 번호·11번 계정 관리자 여부가 시작 전과 같은지 확인한다. */
  async function restoreChain(): Promise<void> {
    if (snapshotId === undefined) {
      return;
    }
    try {
      await revertChain(config.rpcHttpUrl, snapshotId);
    } catch (error) {
      // 되돌리지 못하면 11번 계정 관리자 해제만이라도 하고(시작 전에 관리자가 아니었을 때) 실패로 알린다.
      if (!adminBeforeRun) {
        const authorityClient = createWalletClient({
          account: authority.account,
          chain,
          transport,
        });
        await authorityClient
          .writeContract({
            address: config.contractAddress,
            abi: erbdiBadgeAbi,
            functionName: "revokeAdmin",
            args: [admin.account.address],
          })
          .then((hash) => publicClient.waitForTransactionReceipt({ hash }))
          .catch(() => undefined);
      }
      throw error;
    }
    const blockAfterRun = await publicClient.getBlockNumber({ cacheTime: 0 });
    const adminAfterRun = await isAdminOnChain(admin.address);
    if (blockAfterRun !== blockBeforeRun || adminAfterRun !== adminBeforeRun) {
      throw new Error(
        `체인이 시작 전 상태로 돌아오지 않았다: 블록 ${blockBeforeRun} → ${blockAfterRun}, ` +
          `11번 계정 관리자 ${adminBeforeRun} → ${adminAfterRun}`,
      );
    }
  }

  test("발급 입력: 값을 주고 사전 확인 3가지를 순서대로 거부한다", async () => {
    const input = await adminApi.get(`/api/requests/${requestId}/issue-input`);
    expect(input.status).toBe(200);
    expect(input.body).toEqual({
      requestId,
      equipmentId,
      renter: renter.address,
    });

    // 관리자가 본인 신청도 입력값을 받는다(자기 발급 금지는 없다).
    const selfRequest = await adminApi.post("/api/requests", {
      equipmentId,
      reason: "관리자 본인 신청",
    });
    const selfId = String(prop(selfRequest.body, "id"));
    try {
      const self = await adminApi.get(`/api/requests/${selfId}/issue-input`);
      expect(self.status).toBe(200);
      expect(self.body).toEqual({
        requestId: selfId,
        equipmentId,
        renter: admin.address,
      });
    } finally {
      await pool.query("DELETE FROM request WHERE id = $1", [selfId]);
    }

    // 실제 발급 뒤에는 신청 배지 → 장비 대여권 순서다.
    const { hash, badgeLogIndex } = await issue(requestId, equipmentId, renter.address);
    issueHash = hash;
    issueLogIndex = badgeLogIndex;
    badgeId = await badgeOfRequest(requestId);
    expect(badgeId).not.toBe("0");
    const issued = await adminApi.get(`/api/requests/${requestId}/issue-input`);
    expect(issued.status).toBe(409);
    expect(prop(issued.body, "code")).toBe("request-already-issued");

    const second = await adminApi.get(`/api/requests/${otherRequestId}/issue-input`);
    expect(second.status).toBe(409);
    expect(prop(second.body, "code")).toBe("equipment-badge-active");
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  test("판정: 처리 중 → 반영됨. 실패·대상 아님도 구분한다", async () => {
    const hash = issueHash;
    // 수집기가 멈춰 있으니 처리 중이다.
    const pending = await renterApi.get(`/api/transactions/${issueHash}`);
    expect(pending.status).toBe(200);
    expect(pending.body).toEqual({ hash, result: "pending" });
    // 대문자 해시도 소문자로 바꿔 조회한다.
    const upper = await renterApi.get(`/api/transactions/${hash.toUpperCase()}`);
    expect(upper.body).toEqual({ hash, result: "pending" });

    // 사본을 넣으면 반영됨이다.
    await insertBadgeCopy(hash, issueLogIndex, "ISSUED", "ISSUED");
    const confirmed = await renterApi.get(`/api/transactions/${hash}`);
    expect(confirmed.body).toEqual({ hash, result: "confirmed" });

    // 가스를 지정해 보낸 실패 트랜잭션은 실패다. 가스를 지정하면 추정 단계를 건너뛰고
    // 채굴된 뒤 revert한다(같은 신청 재발급이라 반드시 revert한다).
    const failedHash = await sendFailingIssue();
    const failed = await renterApi.get(`/api/transactions/${failedHash}`);
    expect(failed.body).toEqual({ hash: failedHash, result: "failed" });

    // 대여권과 무관한 트랜잭션은 대상 아님이다.
    const plain = await renterClient.sendTransaction({ to: other.account.address, value: 1n });
    await publicClient.waitForTransactionReceipt({ hash: plain });
    const plainLower = plain.toLowerCase();
    const unrelated = await renterApi.get(`/api/transactions/${plainLower}`);
    expect(unrelated.body).toEqual({ hash: plainLower, result: "unrelated" });

    // 해시 형식이 아니면 not-found다.
    const bad = await renterApi.get("/api/transactions/abc");
    expect(bad.status).toBe(404);
    expect(prop(bad.body, "code")).toBe("not-found");
  });

  test("신청 상세: 상태·처리 중·배지·이력. 남의 신청은 404다", async () => {
    const adminDetail = await adminApi.get(`/api/requests/${requestId}`);
    expect(adminDetail.body).toMatchObject({
      status: "ISSUED",
      pending: false,
      badge: { id: badgeId, status: "ISSUED", mismatch: false, mismatchReasons: [] },
    });
    expect(prop(adminDetail.body, "history")).toHaveLength(1);

    const hidden = await otherApi.get(`/api/requests/${requestId}`);
    expect(hidden.status).toBe(404);
    expect(prop(hidden.body, "code")).toBe("not-found");
  });

  test("장비 상세: 대여자는 가능·불가만, 관리자는 권한자 정보를 본다", async () => {
    const renterDetail = await renterApi.get(`/api/equipment/${equipmentId}`);
    expect(renterDetail.body).toMatchObject({ available: false, pending: false });
    expect(hasKey(renterDetail.body, "holder")).toBe(false);

    const adminDetail = await adminApi.get(`/api/equipment/${equipmentId}`);
    expect(adminDetail.body).toMatchObject({
      available: false,
      pending: false,
      holder: {
        badgeId,
        borrower: { address: renter.address, name: SIGNUP.name },
        badgeStatus: "ISSUED",
        mismatch: false,
      },
    });
  });

  test("수령·반납 흐름과 통계·목록이 따라간다", async () => {
    // 대여자가 수령 확인에 서명한다.
    const receiveHash = await renterClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "receiveBadge",
      args: [BigInt(badgeId)],
    });
    const receiveReceipt = await publicClient.waitForTransactionReceipt({ hash: receiveHash });
    const receiveLogIndex = receiveReceipt.logs[receiveReceipt.logs.length - 1]?.logIndex;
    if (receiveLogIndex === undefined) {
      throw new Error("수령 영수증에 로그가 없다");
    }
    await insertBadgeCopy(receiveHash.toLowerCase(), receiveLogIndex, "RENTED", "RECEIVED");
    const received = await renterApi.get(`/api/transactions/${receiveHash.toLowerCase()}`);
    expect(prop(received.body, "result")).toBe("confirmed");

    const statistics = await adminApi.get("/api/statistics");
    // 통계 값이 DB와 일치하는지 전체 표로 대조한다.
    const { rows: expectedEquipment } = await pool.query<{
      equipmentId: string;
      equipmentName: string;
      issuedCount: number;
      rented: boolean;
    }>(
      `SELECT e.id::text AS "equipmentId", e.name AS "equipmentName",
        count(b.id)::int AS "issuedCount",
        COALESCE(bool_or(b.status = 'RENTED'), false) AS rented
       FROM equipment e LEFT JOIN badge b ON b.equipment_id = e.id
       GROUP BY e.id ORDER BY e.id DESC`,
    );
    expect(prop(statistics.body, "equipment")).toEqual(expectedEquipment);
    const { rows: expectedRequests } = await pool.query<{ status: string | null; total: number }>(
      `SELECT b.status, count(*)::int AS total
       FROM request r LEFT JOIN LATERAL (
         SELECT bg.status FROM badge bg WHERE bg.request_id = r.id ORDER BY bg.id DESC LIMIT 1
       ) b ON true
       GROUP BY b.status`,
    );
    const expectedCounts = { REQUESTED: 0, ISSUED: 0, RENTED: 0, RETURNED: 0 };
    for (const row of expectedRequests) {
      if (row.status === null) {
        expectedCounts.REQUESTED = row.total;
      } else if (row.status === "ISSUED" || row.status === "RENTED" || row.status === "RETURNED") {
        expectedCounts[row.status] = row.total;
      }
    }
    expect(prop(statistics.body, "requests")).toEqual(expectedCounts);
    expect(prop(statistics.body, "syncPending")).toBe(false);

    // 관리자가 반납 확인에 서명한다.
    const returnHash = await adminClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "returnBadge",
      args: [BigInt(badgeId)],
    });
    const returnReceipt = await publicClient.waitForTransactionReceipt({ hash: returnHash });
    const returnLogIndex = returnReceipt.logs[returnReceipt.logs.length - 1]?.logIndex;
    if (returnLogIndex === undefined) {
      throw new Error("반납 영수증에 로그가 없다");
    }
    await insertBadgeCopy(returnHash.toLowerCase(), returnLogIndex, "RETURNED", "RETURNED");

    const detail = await renterApi.get(`/api/requests/${requestId}`);
    expect(detail.body).toMatchObject({ status: "RETURNED", pending: false });
    const equipmentDetail = await adminApi.get(`/api/equipment/${equipmentId}`);
    expect(equipmentDetail.body).toMatchObject({ available: true, holder: null });

    // 발급된 장비는 목록에서 대여 불가, 반납 뒤에는 가능으로 돌아온다.
    const listed = await renterApi.get("/api/equipment?size=100");
    const listedItems = prop(listed.body, "items");
    const row =
      (Array.isArray(listedItems)
        ? listedItems.filter(
            (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
          )
        : []
      ).find((item) => item.id === equipmentId) ?? {};
    expect(row).toMatchObject({ available: true, pending: false });

    // 대여자는 본인 배지 이력만 본다.
    const badges = await otherApi.get(`/api/equipment/${equipmentId}/badges?size=100`);
    expect(prop(badges.body, "total")).toBe(0);
    const mine = await renterApi.get(`/api/equipment/${equipmentId}/badges?size=100`);
    expect(prop(mine.body, "total")).toBe(3);
  });

  test("배포 전 주소면 신청 목록·통계가 503이다", async () => {
    const wrong = await NestFactory.create<NestExpressApplication>(
      createAppModule(loadTestConfig({ contractAddress: randomAddress() })),
      { logger: false },
    );
    configureApp(wrong);
    await wrong.listen(0, "127.0.0.1");
    const address: AddressInfo | string | null = wrong.getHttpServer().address();
    if (address === null || typeof address === "string") {
      throw new Error("포트를 열지 못했다");
    }
    const probe = new ApiClient(`http://127.0.0.1:${address.port}`, config);
    await probe.login(renter);
    try {
      const listed = await probe.get("/api/requests");
      expect(listed.status).toBe(503);
      expect(prop(listed.body, "code")).toBe("chain-unavailable");
      const adminProbe = new ApiClient(`http://127.0.0.1:${address.port}`, config);
      await adminProbe.login(admin);
      const stats = await adminProbe.get("/api/statistics");
      expect(stats.status).toBe(503);
      expect(prop(stats.body, "code")).toBe("chain-unavailable");
    } finally {
      await wrong.close();
    }
    // 같은 지갑의 원래 앱 로그인은 그대로다.
    const listed = await renterApi.get("/api/requests");
    expect(listed.status).toBe(200);
  });
});
