// 수집기 통합 테스트 공통: 실제 설정값, 체인 구동, DB 가드·정리.
// 전제: npm run db:migrate, npm run node (배포는 이미 되어 있다).
// 수집기 데이터(badge·badge_event·sync_state)가 있으면 시작을 거부한다.
// 시험이 만든 행은 끝에 지운다. users·equipment·request는 건드리지 않는다.
// 체인은 evm_snapshot으로 저장하고 끝에 evm_revert로 되돌린다(직접 JSON-RPC 호출).
import { randomInt } from "node:crypto";
import { createServer } from "node:http";
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";
import { Client, type Pool } from "pg";
import {
  type Account,
  type Address,
  type Chain,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  type Hash,
  http,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { createHttpChainClient } from "../src/chain/client.ts";
import { type CollectorConfig, loadCollectorConfig } from "../src/config.ts";
import { createCollectorPool } from "../src/db/pool.ts";
import type { CollectorContext } from "../src/sync/context.ts";
import { beginRun } from "../src/sync/startup.ts";

/** Hardhat 노드 기본 계정 니모닉. 공개된 값이라 로컬 시험에만 쓴다. */
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

export function loadTestCollectorConfig(): CollectorConfig {
  return loadCollectorConfig(process.env);
}

/** Hardhat 기본 계정 주소(소문자). 0번 관리 권한, 1번 관리자, 3번부터 대여자. */
export function hardhatAddress(index: number): LowercaseAddress {
  const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index });
  return normalizeAddress(account.address);
}

/** 계정을 붙여 만든 시험 지갑. 계정이 있으므로 account는 undefined가 아니다. */
export type TestWallet = WalletClient<Transport, Chain, Account>;

export interface TestChain {
  readonly config: CollectorConfig;
  readonly publicClient: PublicClient;
  wallet(index: number): TestWallet;
}

/** 시험 체인 클라이언트. 트랜잭션 전송은 시험 코드에서만 한다(개발자 실행 예외). */
export function createTestChain(config: CollectorConfig): TestChain {
  const transport = http(config.rpcHttpUrl);
  const publicClient = createPublicClient({ chain: hardhat, transport });
  const wallets = new Map<number, TestWallet>();
  return {
    config,
    publicClient,
    wallet(index: number): TestWallet {
      const cached = wallets.get(index);
      if (cached !== undefined) {
        return cached;
      }
      const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index });
      const wallet = createWalletClient({ account, chain: hardhat, transport });
      wallets.set(index, wallet);
      return wallet;
    },
  };
}

async function nodeRpc(method: string, params: unknown[] = []): Promise<unknown> {
  const config = loadTestCollectorConfig();
  const response = await fetch(config.rpcHttpUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null) {
    throw new Error(`노드 응답이 객체가 아니다: ${method}`);
  }
  if ("error" in body && body.error !== undefined && body.error !== null) {
    throw new Error(`노드 요청 실패: ${method} ${JSON.stringify(body.error)}`);
  }
  return "result" in body ? body.result : undefined;
}

/** 체인 스냅샷. 끝에 revertChain으로 되돌린다. */
export async function snapshotChain(): Promise<string> {
  const result = await nodeRpc("evm_snapshot");
  if (typeof result !== "string") {
    throw new Error("스냅샷 ID가 문자열이 아니다");
  }
  return result;
}

/** 스냅샷으로 되돌린다. */
export async function revertChain(snapshotId: string): Promise<void> {
  const result = await nodeRpc("evm_revert", [snapshotId]);
  if (result !== true) {
    throw new Error("스냅샷으로 되돌리지 못했다");
  }
}

/** 방금 닫아 아무도 듣지 않는 로컬 HTTP 주소(노드 연결 실패 재현용). */
export async function closedLocalUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") {
    throw new Error("시험 서버의 포트를 알 수 없다");
  }
  return `http://127.0.0.1:${address.port}`;
}

/** 다른 식별자와 겹치지 않는 시험용 신청·장비 식별자. */
export function uniqueIds(): { requestId: bigint; equipmentId: bigint } {
  return {
    requestId: BigInt(randomInt(500_000, 999_999)),
    equipmentId: BigInt(randomInt(500_000, 999_999)),
  };
}

/** 수집기 테이블이 비어 있는지 확인한다. 행이 있으면 거부하고 멈춘다. */
export async function guardCollectorTablesEmpty(pool: Pool): Promise<void> {
  const badge = await pool.query("SELECT count(*) AS count FROM badge");
  const events = await pool.query("SELECT count(*) AS count FROM badge_event");
  const sync = await pool.query("SELECT count(*) AS count FROM sync_state");
  const counts = [
    Number(badge.rows[0]?.count ?? 0),
    Number(events.rows[0]?.count ?? 0),
    Number(sync.rows[0]?.count ?? 0),
  ];
  if (counts.some((count) => count !== 0)) {
    throw new Error(
      "수집기 테이블(badge·badge_event·sync_state)에 행이 있다. 개발 데이터를 비운 뒤 다시 실행한다.",
    );
  }
}

/** 시험이 만든 수집기 행을 지운다(users·equipment·request는 건드리지 않는다). */
export async function cleanupCollectorTables(pool: Pool): Promise<void> {
  await pool.query("DELETE FROM badge_event");
  await pool.query("DELETE FROM badge");
  await pool.query("DELETE FROM sync_state");
}

export interface CollectorTestBed {
  readonly config: CollectorConfig;
  readonly pool: Pool;
  readonly lockClient: Client;
  readonly chain: TestChain;
  readonly ctx: CollectorContext;
  readonly runToken: string;
  readonly contractAddress: Address;
}

/** 잠금·토큰·문맥을 갖춘 시험대. 행이 있으면 거부한다. */
export async function setupCollectorBed(): Promise<CollectorTestBed> {
  const config = loadTestCollectorConfig();
  const pool = createCollectorPool(config.databaseUrl);
  await guardCollectorTablesEmpty(pool);
  const lockClient = new Client({ connectionString: config.databaseUrl });
  await lockClient.connect();
  const begun = await beginRun(lockClient, config);
  if (!begun.locked) {
    throw new Error("다른 수집기가 실행 중이다");
  }
  const chain = createTestChain(config);
  const bed: CollectorTestBed = {
    config,
    pool,
    lockClient,
    chain,
    ctx: {
      pool,
      http: createHttpChainClient(config.rpcHttpUrl, config.rpcRequestTimeoutMs),
      config,
      getRunToken: () => bed.runToken,
    },
    runToken: begun.runToken,
    contractAddress: config.contractAddress,
  };
  return bed;
}

export async function teardownCollectorBed(bed: CollectorTestBed): Promise<void> {
  await cleanupCollectorTables(bed.pool).catch(() => undefined);
  await bed.pool.end().catch(() => undefined);
  await bed.lockClient.end().catch(() => undefined);
}

/** 발급 트랜잭션을 보낸다(호출 = 관리자). */
export async function sendIssue(
  bed: CollectorTestBed,
  options: { requestId: bigint; equipmentId: bigint; renterIndex?: number; adminIndex?: number },
): Promise<{ hash: Hash; blockNumber: number; badgeId: bigint }> {
  const admin = bed.chain.wallet(options.adminIndex ?? 1);
  const renter = hardhatAddress(options.renterIndex ?? 3);
  const data = encodeFunctionData({
    abi: erbdiBadgeAbi,
    functionName: "issueBadge",
    args: [options.requestId, options.equipmentId, renter],
  });
  const hash = await admin.sendTransaction({
    to: bed.contractAddress,
    data,
    account: admin.account,
  });
  const receipt = await bed.chain.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`발급 트랜잭션이 실패했다: ${hash}`);
  }
  const badgeId = await bed.chain.publicClient.readContract({
    address: bed.contractAddress,
    abi: erbdiBadgeAbi,
    functionName: "badgeByRequest",
    args: [options.requestId],
  });
  return { hash, blockNumber: Number(receipt.blockNumber), badgeId };
}

/** 수령 트랜잭션을 보낸다(호출 = 그 배지의 대여자). */
export async function sendReceive(
  bed: CollectorTestBed,
  options: { badgeId: bigint; renterIndex?: number },
): Promise<{ hash: Hash; blockNumber: number }> {
  const renter = bed.chain.wallet(options.renterIndex ?? 3);
  const data = encodeFunctionData({
    abi: erbdiBadgeAbi,
    functionName: "receiveBadge",
    args: [options.badgeId],
  });
  const hash = await renter.sendTransaction({
    to: bed.contractAddress,
    data,
    account: renter.account,
  });
  const receipt = await bed.chain.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`수령 트랜잭션이 실패했다: ${hash}`);
  }
  return { hash, blockNumber: Number(receipt.blockNumber) };
}

/** 반납 트랜잭션을 보낸다(호출 = 관리자). */
export async function sendReturn(
  bed: CollectorTestBed,
  options: { badgeId: bigint; adminIndex?: number },
): Promise<{ hash: Hash; blockNumber: number }> {
  const admin = bed.chain.wallet(options.adminIndex ?? 1);
  const data = encodeFunctionData({
    abi: erbdiBadgeAbi,
    functionName: "returnBadge",
    args: [options.badgeId],
  });
  const hash = await admin.sendTransaction({
    to: bed.contractAddress,
    data,
    account: admin.account,
  });
  const receipt = await bed.chain.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`반납 트랜잭션이 실패했다: ${hash}`);
  }
  return { hash, blockNumber: Number(receipt.blockNumber) };
}

/** 되돌려지는 호출을 보낸다. 전송 단계에서 거부되면 true다(Hardhat 동작). */
export async function sendRevertingIssue(
  bed: CollectorTestBed,
  options: { requestId: bigint; equipmentId: bigint },
): Promise<{ rejectedAtSend: boolean }> {
  const admin = bed.chain.wallet(1);
  const data = encodeFunctionData({
    abi: erbdiBadgeAbi,
    functionName: "issueBadge",
    args: [options.requestId, options.equipmentId, hardhatAddress(3)],
  });
  try {
    const hash = await admin.sendTransaction({
      to: bed.contractAddress,
      data,
      account: admin.account,
    });
    const receipt = await bed.chain.publicClient.waitForTransactionReceipt({ hash });
    return { rejectedAtSend: receipt.status !== "success" };
  } catch {
    return { rejectedAtSend: true };
  }
}
