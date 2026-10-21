// 끝 블록 해시가 읽기 전 블록 조회 응답에서 오는지 확인한다(DB·노드 없이 돈다).
import type { LowercaseAddress, LowercaseHash } from "@erbdi/shared";
import type { Pool } from "pg";
import type { PublicClient } from "viem";
import { describe, expect, test } from "vitest";
import type { CollectorConfig } from "../config.ts";
import type { CollectorContext } from "./context.ts";
import { recoverToConfirmed } from "./recovery.ts";

const CONTRACT_ADDRESS: LowercaseAddress = `0x${"1".repeat(40)}`;
const CHECKED_HASH: LowercaseHash = `0x${"0".repeat(64)}`;
const LATEST_HASH: LowercaseHash = `0x${"a".repeat(64)}`;
const CONFIRMED_HASH: LowercaseHash = `0x${"b".repeat(64)}`;
const RECHECKED_HASH: LowercaseHash = `0x${"c".repeat(64)}`;

interface BlockCall {
  readonly blockTag?: string;
  readonly blockNumber?: bigint;
}

function collectorConfig(confirmations: number): CollectorConfig {
  return {
    rpcHttpUrl: "http://127.0.0.1:8545",
    rpcWsUrl: "ws://127.0.0.1:8545",
    chainId: 31337,
    contractAddress: CONTRACT_ADDRESS,
    databaseUrl: "postgres://localhost/erbdi",
    confirmations,
    consistencyCheckIntervalMs: 60_000,
    reconnectIntervalMs: 1_000,
    advisoryLockKey: 3133701,
    rpcRequestTimeoutMs: 5_000,
  };
}

interface TestContext {
  readonly ctx: CollectorContext;
  readonly blockCalls: BlockCall[];
  readonly queries: Array<{ readonly text: string; readonly values?: unknown[] }>;
}

/**
 * 블록 9가 최신이고 확인 완료 블록이 4인 문맥을 만든다.
 * getBlock은 블록 번호로 다시 조회하면 다른 해시를 돌려준다(재조회 여부 확인용).
 */
function createTestContext(confirmations: number): TestContext {
  const blockCalls: BlockCall[] = [];
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const syncRow = {
    chain_id: "31337",
    contract_address: CONTRACT_ADDRESS,
    checked_block_number: "4",
    checked_block_hash: CHECKED_HASH,
    last_applied_block_number: null,
    last_applied_block_hash: null,
    run_token: "test-token",
  };
  const client = {
    query: async (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      if (text.startsWith("SELECT * FROM sync_state")) {
        return { rows: [syncRow], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release: () => undefined,
  };
  const http = {
    getBlock: async (call: BlockCall) => {
      blockCalls.push(call);
      if (call.blockTag === "latest") {
        return { number: 9n, hash: LATEST_HASH };
      }
      if (call.blockNumber === 9n) {
        return { number: 9n, hash: RECHECKED_HASH };
      }
      if (call.blockNumber === BigInt(9 - confirmations)) {
        return { number: call.blockNumber, hash: CONFIRMED_HASH };
      }
      throw new Error(`예상하지 않은 블록 조회: ${String(call.blockNumber)}`);
    },
    getLogs: async () => [],
  };
  return {
    ctx: {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
      pool: { connect: async () => client } as unknown as Pool,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 노드
      http: http as unknown as PublicClient,
      config: collectorConfig(confirmations),
      getRunToken: () => "test-token",
    },
    blockCalls,
    queries,
  };
}

function checkedBlockUpdate(queries: TestContext["queries"]) {
  return queries.find((query) =>
    query.text.startsWith("UPDATE sync_state SET checked_block_number"),
  );
}

describe("recoverToConfirmed 끝 블록", () => {
  test("확인 완료 블록을 읽기 전 블록 조회 응답의 번호·해시로 옮긴다", async () => {
    const { ctx, blockCalls, queries } = createTestContext(0);

    const outcome = await recoverToConfirmed(ctx);

    expect(outcome.applied).toBe(0);
    // 반영 뒤 블록을 다시 조회하지 않고, 읽기 전 응답의 해시를 그대로 쓴다.
    expect(blockCalls).toEqual([{ blockTag: "latest" }]);
    expect(checkedBlockUpdate(queries)?.values).toEqual([9, LATEST_HASH]);
  });

  test("확인 대기 수가 있으면 확정 블록을 읽기 전에 조회해 그 해시를 쓴다", async () => {
    const { ctx, blockCalls, queries } = createTestContext(2);

    const outcome = await recoverToConfirmed(ctx);

    expect(outcome.applied).toBe(0);
    expect(blockCalls).toEqual([{ blockTag: "latest" }, { blockNumber: 7n }]);
    expect(checkedBlockUpdate(queries)?.values).toEqual([7, CONFIRMED_HASH]);
  });
});
