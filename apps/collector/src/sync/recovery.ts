// 누락 복구(수집기 문서 6.1의 4, 6.3 재연결의 마지막 단계).
// 확인 완료 블록 다음 블록(NULL이면 0번)부터 확정 블록까지 eth_getLogs로 읽어
// 블록 번호, 로그 인덱스 순으로 반영한다.
// 끝 블록은 읽기 전에 블록 조회로 정하고 그 응답의 번호·해시를 쓴다.

import { applyChainLog } from "../apply/apply-event.ts";
import { restoreBadgeFromChain } from "../apply/restore-state.ts";
import type { ChainLog } from "../chain/client.ts";
import {
  fetchLogs,
  getBlockTime,
  getConfirmedBlock,
  getTransactionSender,
  readBadgeView,
  resolveBlockTimes,
} from "../chain/client.ts";
import { getSyncState } from "../db/sync-state.ts";
import { sortChainLogs, throwIfDiscarded } from "../pipeline/queue.ts";
import type { CollectorContext } from "./context.ts";
import { advanceCheckedTo } from "./startup.ts";

/** 반영 건수. */
export interface ApplyCounts {
  readonly applied: number;
  readonly skipped: number;
  readonly restored: bigint[];
}

/** fromBlock·toBlock은 getLogs로 실제 읽은 범위다(로그가 없어도 읽은 범위). */
export interface RecoverOutcome extends ApplyCounts {
  readonly fromBlock: number;
  readonly toBlock: number;
}

/** 지정 범위를 복구한다. 확인 완료 블록 이동은 호출자가 한다. */
export async function recoverRange(
  ctx: CollectorContext,
  fromBlock: number,
  toBlock: number,
  signal?: AbortSignal,
): Promise<RecoverOutcome> {
  if (toBlock < fromBlock) {
    return { fromBlock, toBlock, applied: 0, skipped: 0, restored: [] };
  }
  throwIfDiscarded(signal);
  const logs = await fetchLogs(ctx.http, ctx.config.contractAddress, fromBlock, toBlock);
  const sorted = sortChainLogs(logs);
  const times = await resolveBlockTimes(ctx.http, sorted);
  const counts = await applyLogsInOrder(ctx, sorted, times, signal);
  return { fromBlock, toBlock, ...counts };
}

/** 확인 완료 블록 다음부터 확정 블록까지 복구하고 확인 완료 블록을 옮긴다. */
export async function recoverToConfirmed(
  ctx: CollectorContext,
  signal?: AbortSignal,
): Promise<RecoverOutcome> {
  const client = await ctx.pool.connect();
  let fromBlock: number;
  try {
    const state = await getSyncState(client);
    fromBlock =
      state?.checkedBlockNumber === null || state?.checkedBlockNumber === undefined
        ? 0
        : state.checkedBlockNumber + 1;
  } finally {
    client.release();
  }
  throwIfDiscarded(signal);
  const endBlock = await getConfirmedBlock(ctx.http, ctx.config.confirmations);
  throwIfDiscarded(signal);
  if (endBlock.number < fromBlock) {
    return { fromBlock, toBlock: endBlock.number, applied: 0, skipped: 0, restored: [] };
  }
  const outcome = await recoverRange(ctx, fromBlock, endBlock.number, signal);
  await advanceCheckedTo(ctx, endBlock, signal);
  return outcome;
}

/** 구독 알림 1건을 반영한다. 시각은 로그 값, 없으면 블록 조회다. */
export async function applyLiveLog(ctx: CollectorContext, log: ChainLog): Promise<void> {
  const blockTime = log.blockTimestamp ?? (await getBlockTime(ctx.http, log.blockNumber));
  if (blockTime === null) {
    throw new Error(`블록이 없다: ${log.blockNumber}`);
  }
  const outcome = await applyChainLog(ctx.pool, ctx.getRunToken(), log, blockTime, (hash) =>
    getTransactionSender(ctx.http, hash),
  );
  if (outcome.result === "applied-needs-restore") {
    await restoreBadgeFromChain(
      ctx.pool,
      {
        readBadge: (badgeId) => readBadgeView(ctx.http, ctx.config.contractAddress, badgeId),
      },
      outcome.badgeId,
      ctx.getRunToken(),
    );
  }
}

/** 로그를 순서대로 반영하고 전환 실패분은 상태 복구한다. */
export async function applyLogsInOrder(
  ctx: CollectorContext,
  logs: readonly ChainLog[],
  times: ReadonlyMap<number, Date>,
  signal?: AbortSignal,
): Promise<ApplyCounts> {
  let applied = 0;
  let skipped = 0;
  const restored: bigint[] = [];
  for (const log of logs) {
    throwIfDiscarded(signal);
    const blockTime = times.get(log.blockNumber);
    if (blockTime === undefined) {
      throw new Error(`블록 시각이 없다: ${log.blockNumber}`);
    }
    const outcome = await applyChainLog(ctx.pool, ctx.getRunToken(), log, blockTime, (hash) =>
      getTransactionSender(ctx.http, hash),
    );
    if (outcome.result === "applied") {
      applied += 1;
    } else if (outcome.result === "skipped-duplicate") {
      skipped += 1;
    } else if (outcome.result === "applied-needs-restore") {
      applied += 1;
      const result = await restoreBadgeFromChain(
        ctx.pool,
        {
          readBadge: (badgeId) => readBadgeView(ctx.http, ctx.config.contractAddress, badgeId),
        },
        outcome.badgeId,
        ctx.getRunToken(),
      );
      if (result.restored) {
        restored.push(outcome.badgeId);
      }
    }
  }
  return { applied, skipped, restored };
}
