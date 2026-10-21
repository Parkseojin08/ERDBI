// 정합성 확인(수집기 문서 6.2의 2~5). CONSISTENCY_CHECK_INTERVAL마다 실행한다.
// 1. 저장한 두 블록의 해시를 노드와 비교한다. 다르면 초기화로 보고 7.1 범위를 비운 뒤 0번부터 다시 읽는다.
// 2. 확인 완료 블록 다음부터 확정 블록까지 getLogs로 읽어 DB와 대기 큐 둘 다에 없는 이벤트를 찾는다.
// 3. 찾은 이벤트는 badge_event에 추가하고 빈 시각·발급 주체를 채운 뒤 상태 복구(7.2) 대상으로 넘긴다.
// 4. DB의 유효 배지 중 대기 큐에 알림이 없는 배지를 끝 블록 기준 컨트랙트 상태와 비교해 복구한다.
// 5. 누락을 찾았으면(구독이 제대로 동작하지 않은 것) 4까지 끝낸 뒤 6.3대로 재연결한다.
import { badgeStatusCodeFromContract, decodeBadgeLog } from "@erbdi/shared";
import { storeFoundEvent } from "../apply/apply-event.ts";
import { restoreBadgeFromChain } from "../apply/restore-state.ts";
import type { ChainLog } from "../chain/client.ts";
import {
  fetchLogs,
  getConfirmedBlock,
  getTransactionSender,
  readBadgeView,
  resolveBlockTimes,
} from "../chain/client.ts";
import { listActiveBadges } from "../db/badge.ts";
import { hasBadgeEvent } from "../db/badge-event.ts";
import { getSyncState } from "../db/sync-state.ts";
import { type PendingQueue, sortChainLogs, throwIfDiscarded } from "../pipeline/queue.ts";
import type { CollectorContext } from "./context.ts";
import { recoverToConfirmed } from "./recovery.ts";
import { advanceCheckedTo, checkAndResetIfNeeded } from "./startup.ts";

export interface ConsistencyOutcome {
  /** 초기화 감지로 비우고 다시 읽었다. */
  readonly reset: boolean;
  readonly resetReason: string | null;
  /** 새로 찾아 저장한 이벤트 수. 0보다 크면 호출자가 재연결한다. */
  readonly foundEvents: number;
  readonly restoredBadges: bigint[];
  readonly reconnectNeeded: boolean;
}

export async function runConsistencyCheck(
  ctx: CollectorContext,
  pending: PendingQueue<ChainLog>,
  signal?: AbortSignal,
): Promise<ConsistencyOutcome> {
  throwIfDiscarded(signal);
  const reset = await checkAndResetIfNeeded(ctx);
  if (reset.reset) {
    const recovered = await recoverToConfirmed(ctx, signal);
    return {
      reset: true,
      resetReason: reset.reason,
      foundEvents: recovered.applied,
      restoredBadges: recovered.restored,
      reconnectNeeded: false,
    };
  }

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

  let foundEvents = 0;
  const restoredBadges: bigint[] = [];
  if (endBlock.number >= fromBlock) {
    const logs = await fetchLogs(ctx.http, ctx.config.contractAddress, fromBlock, endBlock.number);
    const times = await resolveBlockTimes(ctx.http, sortChainLogs(logs));
    const pendingKeys = pendingKeysOf(pending);
    const checkClient = await ctx.pool.connect();
    try {
      for (const log of sortChainLogs(logs)) {
        throwIfDiscarded(signal);
        if (
          log.removed ||
          decodeBadgeLog({ topics: log.topics, data: log.data }).kind === "ignored"
        ) {
          continue;
        }
        const key = `${log.transactionHash}:${log.logIndex}`;
        if (pendingKeys.has(key)) {
          continue;
        }
        if (await hasBadgeEvent(checkClient, log.transactionHash, log.logIndex)) {
          continue;
        }
        const blockTime = times.get(log.blockNumber);
        if (blockTime === undefined) {
          throw new Error(`블록 시각이 없다: ${log.blockNumber}`);
        }
        const stored = await storeFoundEvent(ctx.pool, ctx.getRunToken(), log, blockTime, (hash) =>
          getTransactionSender(ctx.http, hash),
        );
        if (stored.stored) {
          foundEvents += 1;
          const result = await restoreBadgeFromChain(
            ctx.pool,
            {
              readBadge: (badgeId) =>
                readBadgeView(ctx.http, ctx.config.contractAddress, badgeId, endBlock.number),
            },
            stored.badgeId,
            ctx.getRunToken(),
          );
          if (result.restored) {
            restoredBadges.push(stored.badgeId);
          }
        }
      }
    } finally {
      checkClient.release();
    }
    await advanceCheckedTo(ctx, endBlock, signal);
  }

  const pendingBadgeIds = pendingBadgeIdsOf(pending);
  const badgeClient = await ctx.pool.connect();
  try {
    const active = await listActiveBadges(badgeClient);
    for (const badge of active) {
      throwIfDiscarded(signal);
      if (pendingBadgeIds.has(badge.id)) {
        continue;
      }
      const view = await readBadgeView(
        ctx.http,
        ctx.config.contractAddress,
        BigInt(badge.id),
        endBlock.number,
      );
      const chainCode = view === null ? null : badgeStatusCodeFromContract(view.status);
      if (chainCode === badge.status) {
        continue;
      }
      const result = await restoreBadgeFromChain(
        ctx.pool,
        {
          readBadge: (badgeId) =>
            readBadgeView(ctx.http, ctx.config.contractAddress, badgeId, endBlock.number),
        },
        BigInt(badge.id),
        ctx.getRunToken(),
      );
      if (result.restored) {
        restoredBadges.push(BigInt(badge.id));
      }
    }
  } finally {
    badgeClient.release();
  }

  return {
    reset: false,
    resetReason: null,
    foundEvents,
    restoredBadges,
    reconnectNeeded: foundEvents > 0,
  };
}

function pendingKeysOf(pending: PendingQueue<ChainLog>): Set<string> {
  const keys = new Set<string>();
  for (const log of pending.toArray()) {
    keys.add(`${log.transactionHash}:${log.logIndex}`);
  }
  return keys;
}

function pendingBadgeIdsOf(pending: PendingQueue<ChainLog>): Set<string> {
  const ids = new Set<string>();
  for (const log of pending.toArray()) {
    const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
    if (decoded.kind !== "ignored") {
      ids.add(decoded.badgeId.toString());
    }
  }
  return ids;
}
