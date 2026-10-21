// 배지와 무관한 로그는 DB를 쓰지 않는지 확인한다(DB·노드 없이 돈다).
// 마지막 반영 블록은 반영한 이벤트 중 가장 뒤 블록이다(수집기 문서 4.1, 6.2의 1).
import { erbdiBadgeAbi } from "@erbdi/contracts";
import type { LowercaseAddress, LowercaseHash } from "@erbdi/shared";
import type { Pool } from "pg";
import { encodeEventTopics, type Hex, isHex } from "viem";
import { describe, expect, test } from "vitest";
import type { ChainLog } from "../chain/client.ts";
import { applyChainLog } from "./apply-event.ts";

const CONTRACT_ADDRESS: LowercaseAddress = `0x${"1".repeat(40)}`;
const ADMIN_ADDRESS: LowercaseAddress = `0x${"2".repeat(40)}`;
const BLOCK_HASH: LowercaseHash = `0x${"a".repeat(64)}`;
const TX_HASH: LowercaseHash = `0x${"b".repeat(64)}`;

/** connect가 불리면 기록만 하는 가짜 Pool. */
function recordingPool(): { readonly pool: Pool; readonly connects: () => number } {
  let count = 0;
  const pool = {
    connect: async () => {
      count += 1;
      throw new Error("무시한 로그에서 DB 연결을 열었다");
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
  return { pool: pool as unknown as Pool, connects: () => count };
}

function adminRegisteredLog(): ChainLog {
  const topics = encodeEventTopics({
    abi: erbdiBadgeAbi,
    eventName: "AdminRegistered",
    args: { admin: ADMIN_ADDRESS },
  });
  return {
    address: CONTRACT_ADDRESS,
    blockHash: BLOCK_HASH,
    blockNumber: 2,
    transactionHash: TX_HASH,
    logIndex: 0,
    topics: topics.filter((topic): topic is Hex => isHex(topic)),
    data: "0x",
    removed: false,
    blockTimestamp: null,
  };
}

describe("applyChainLog 무시한 로그", () => {
  test("관리자 등록 로그는 무시하고 마지막 반영 블록을 옮기지 않는다", async () => {
    const { pool, connects } = recordingPool();

    const outcome = await applyChainLog(pool, "test-token", adminRegisteredLog(), new Date(0));

    expect(outcome).toEqual({ result: "ignored" });
    expect(connects()).toBe(0);
  });

  test("해석할 수 없는 로그도 DB를 쓰지 않는다", async () => {
    const { pool, connects } = recordingPool();
    const log: ChainLog = { ...adminRegisteredLog(), topics: [], data: "0x" };

    const outcome = await applyChainLog(pool, "test-token", log, new Date(0));

    expect(outcome).toEqual({ result: "ignored" });
    expect(connects()).toBe(0);
  });
});
