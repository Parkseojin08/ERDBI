// 이벤트 1개 = DB 트랜잭션 1개(이벤트 저장, badge 갱신, 마지막 반영 블록 갱신).
// 트랜잭션의 첫 문장은 실행 토큰 확인이다. 0행이면 취소하고 처리를 멈춘다.
import {
  badgeEventTypeOf,
  type DecodedBadgeEvent,
  decodeBadgeLog,
  isValidTransition,
  signerOf,
} from "@erbdi/shared";
import type { Pool } from "pg";
import type { ChainLog } from "../chain/client.ts";
import {
  fillBadgeGaps,
  getBadge,
  insertIssuedBadge,
  markBadgeReceived,
  markBadgeReturned,
} from "../db/badge.ts";
import { insertBadgeEvent } from "../db/badge-event.ts";
import {
  assertRunToken,
  getSyncState,
  RunTokenMismatchError,
  updateLastAppliedBlock,
} from "../db/sync-state.ts";

export type ApplyOutcome =
  | { readonly result: "applied" }
  | { readonly result: "skipped-duplicate" }
  | { readonly result: "ignored" }
  | { readonly result: "applied-needs-restore"; readonly badgeId: bigint };

/**
 * 로그 1개를 반영한다. blockTime은 로그의 blockTimestamp,
 * 없으면 블록 조회로 정한 값이다.
 */
export async function applyChainLog(
  pool: Pool,
  runToken: string,
  log: ChainLog,
  blockTime: Date,
): Promise<ApplyOutcome> {
  if (log.removed) {
    return { result: "ignored" };
  }
  const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
  if (decoded.kind === "ignored") {
    await advanceLastAppliedOnly(pool, runToken, log);
    return { result: "ignored" };
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
    const eventType = badgeEventTypeOf(decoded);
    const signer = signerOf(decoded);
    if (eventType === null || signer === null) {
      throw new Error("해석된 이벤트의 종류·서명자가 없다");
    }
    const badgeId = badgeIdOf(decoded);
    const stored = await insertBadgeEvent(client, {
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      eventType,
      badgeId,
      signerAddress: signer,
      blockNumber: log.blockNumber,
      blockTime,
    });
    if (!stored) {
      await client.query("ROLLBACK");
      return { result: "skipped-duplicate" };
    }
    const current = await getBadge(client, badgeId);
    if (isValidTransition(current?.status ?? null, eventType)) {
      await applyValidTransition(client, decoded, blockTime);
      await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
      await client.query("COMMIT");
      return { result: "applied" };
    }
    await fillBadgeGaps(client, badgeId, gapsOf(decoded, blockTime));
    await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
    await client.query("COMMIT");
    return { result: "applied-needs-restore", badgeId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type FoundOutcome =
  | { readonly stored: true; readonly badgeId: bigint }
  | { readonly stored: false };

/**
 * 정합성 확인·이력 재수집이 찾은 이벤트 저장. badge 전이는 하지 않고
 * 빈 시각·발급 주체만 채운 뒤 상태 복구 대상으로 넘긴다(수집기 문서 7.2).
 * 마지막 반영 블록은 앞으로만 옮긴다(오래된 범위 재수집 때 뒤로 가지 않는다).
 */
export async function storeFoundEvent(
  pool: Pool,
  runToken: string,
  log: ChainLog,
  blockTime: Date,
): Promise<FoundOutcome> {
  if (log.removed) {
    return { stored: false };
  }
  const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
  if (decoded.kind === "ignored") {
    return { stored: false };
  }
  const eventType = badgeEventTypeOf(decoded);
  const signer = signerOf(decoded);
  if (eventType === null || signer === null) {
    return { stored: false };
  }
  const badgeId = badgeIdOf(decoded);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
    const stored = await insertBadgeEvent(client, {
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      eventType,
      badgeId,
      signerAddress: signer,
      blockNumber: log.blockNumber,
      blockTime,
    });
    if (!stored) {
      await client.query("ROLLBACK");
      return { stored: false };
    }
    await fillBadgeGaps(client, badgeId, gapsOf(decoded, blockTime));
    const state = await getSyncState(client);
    if (
      state?.lastAppliedBlockNumber === null ||
      state?.lastAppliedBlockNumber === undefined ||
      log.blockNumber > state.lastAppliedBlockNumber
    ) {
      await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
    }
    await client.query("COMMIT");
    return { stored: true, badgeId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function badgeIdOf(decoded: DecodedBadgeEvent): bigint {
  switch (decoded.kind) {
    case "issued":
    case "received":
    case "returned":
      return decoded.badgeId;
    case "ignored":
      throw new Error("무시한 로그에 배지가 없다");
    default:
      throw new Error("모르는 이벤트 종류다");
  }
}

/** 전환 검사 실패 때 빈 칸만 채운다. 복구는 상태 복구 절차가 한다. */
function gapsOf(decoded: DecodedBadgeEvent, blockTime: Date): Parameters<typeof fillBadgeGaps>[2] {
  switch (decoded.kind) {
    case "issued":
      return { issuedAt: blockTime, issuerAddress: decoded.admin };
    case "received":
      return { receivedAt: blockTime };
    case "returned":
      return { returnedAt: blockTime };
    case "ignored":
      throw new Error("무시한 로그에 빈 칸이 없다");
    default:
      throw new Error("모르는 이벤트 종류다");
  }
}

async function applyValidTransition(
  client: Parameters<typeof getBadge>[0],
  decoded: DecodedBadgeEvent,
  blockTime: Date,
): Promise<void> {
  switch (decoded.kind) {
    case "issued":
      await insertIssuedBadge(client, {
        badgeId: decoded.badgeId,
        requestId: decoded.requestId,
        equipmentId: decoded.equipmentId,
        borrowerAddress: decoded.renter,
        issuedAt: blockTime,
        issuerAddress: decoded.admin,
      });
      break;
    case "received":
      await markBadgeReceived(client, decoded.badgeId, blockTime);
      break;
    case "returned":
      await markBadgeReturned(client, decoded.badgeId, blockTime);
      break;
    case "ignored":
      throw new Error("무시한 로그는 반영하지 않는다");
  }
}

/**
 * 3개 외 로그는 반영할 것이 없지만 마지막 반영 블록만 앞으로 옮긴다.
 * 되돌린 범위를 다시 읽을 때 뒤로 가지 않게 단조 증가만 한다.
 */
async function advanceLastAppliedOnly(pool: Pool, runToken: string, log: ChainLog): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
    const state = await getSyncState(client);
    if (state?.lastAppliedBlockNumber === null || state?.lastAppliedBlockNumber === undefined) {
      await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
    } else if (log.blockNumber > state.lastAppliedBlockNumber) {
      await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export { RunTokenMismatchError };
