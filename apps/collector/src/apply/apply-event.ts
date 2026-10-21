// 이벤트 1개 = DB 트랜잭션 1개(이벤트 저장, badge 갱신, 마지막 반영 블록 갱신).
// 트랜잭션의 첫 문장은 실행 토큰 확인이다. 0행이면 취소하고 처리를 멈춘다.
// 3개 이벤트가 아닌 로그는 반영할 것이 없으므로 DB를 쓰지 않는다(마지막 반영 블록도 그대로).
// 서명자(발급·반납의 관리자)는 로그가 든 트랜잭션의 보낸 주소(from)다. DB 트랜잭션 전에 노드에서 얻는다.
// 조회가 실패하면 예외를 그대로 던지고, 호출자가 처리를 멈춰 재시도한다(값을 추측하지 않는다).
import {
  badgeEventTypeOf,
  type DecodedBadgeEvent,
  decodeBadgeLog,
  isValidTransition,
  type LowercaseAddress,
  type LowercaseHash,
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

/** 트랜잭션 해시로 보낸 주소(소문자)를 얻는 함수. 실패하면 던진다. */
export type TxSenderLookup = (txHash: LowercaseHash) => Promise<LowercaseAddress>;

export type ApplyOutcome =
  | { readonly result: "applied" }
  | { readonly result: "skipped-duplicate" }
  | { readonly result: "ignored" }
  | { readonly result: "applied-needs-restore"; readonly badgeId: bigint };

/**
 * 로그 1개를 반영한다. blockTime은 로그의 blockTimestamp,
 * 없으면 블록 조회로 정한 값이다. lookupSender는 배지 이벤트일 때만 호출한다.
 */
export async function applyChainLog(
  pool: Pool,
  runToken: string,
  log: ChainLog,
  blockTime: Date,
  lookupSender: TxSenderLookup,
): Promise<ApplyOutcome> {
  if (log.removed) {
    return { result: "ignored" };
  }
  const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
  if (decoded.kind === "ignored") {
    // 배지 3개 이벤트가 아닌 로그(관리자 등록·해제 등)는 반영하지 않으므로
    // 마지막 반영 블록(반영한 이벤트 중 가장 뒤 블록, 4.1)도 옮기지 않는다.
    return { result: "ignored" };
  }
  const eventType = badgeEventTypeOf(decoded);
  const signer = signerOf(decoded, await lookupSender(log.transactionHash));
  if (eventType === null || signer === null) {
    throw new Error("해석된 이벤트의 종류·서명자가 없다");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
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
      await applyValidTransition(client, decoded, signer, blockTime);
      await updateLastAppliedBlock(client, log.blockNumber, log.blockHash);
      await client.query("COMMIT");
      return { result: "applied" };
    }
    await fillBadgeGaps(client, badgeId, gapsOf(decoded, signer, blockTime));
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
  lookupSender: TxSenderLookup,
): Promise<FoundOutcome> {
  if (log.removed) {
    return { stored: false };
  }
  const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
  if (decoded.kind === "ignored") {
    return { stored: false };
  }
  const eventType = badgeEventTypeOf(decoded);
  const signer = signerOf(decoded, await lookupSender(log.transactionHash));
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
    await fillBadgeGaps(client, badgeId, gapsOf(decoded, signer, blockTime));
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

/**
 * 전환 검사 실패 때 빈 칸만 채운다. 복구는 상태 복구 절차가 한다.
 * 발급 주체(issuer_address)는 발급 트랜잭션의 보낸 주소, 즉 서명자다.
 */
function gapsOf(
  decoded: DecodedBadgeEvent,
  signer: LowercaseAddress,
  blockTime: Date,
): Parameters<typeof fillBadgeGaps>[2] {
  switch (decoded.kind) {
    case "issued":
      return { issuedAt: blockTime, issuerAddress: signer };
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
  signer: LowercaseAddress,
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
        issuerAddress: signer,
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

export { RunTokenMismatchError };
