// 이력 재수집(수동, 확인 완료 블록 이전 누락 의심).
// 지정 블록 범위의 badge_event를 getLogs로 읽어 없는 이벤트만 추가한다. badge는 유지한다.
// 상태 복구와 섞지 않는다(오래된 이벤트가 현재 상태를 되돌리면 안 된다).
import { badgeEventTypeOf, decodeBadgeLog, signerOf } from "@erbdi/shared";
import { fetchLogs, getTransactionSender, resolveBlockTimes } from "../chain/client.ts";
import { hasBadgeEvent, insertBadgeEvent } from "../db/badge-event.ts";
import { assertRunToken } from "../db/sync-state.ts";
import { sortChainLogs } from "../pipeline/queue.ts";
import type { CollectorContext } from "./context.ts";

/** 지정 범위를 재수집한다. 새로 추가한 이벤트 수를 돌려준다. */
export async function rescanHistory(
  ctx: CollectorContext,
  fromBlock: number,
  toBlock: number,
): Promise<{ readonly added: number }> {
  if (toBlock < fromBlock) {
    return { added: 0 };
  }
  const logs = await fetchLogs(ctx.http, ctx.config.contractAddress, fromBlock, toBlock);
  const times = await resolveBlockTimes(ctx.http, sortChainLogs(logs));
  let added = 0;
  const checkClient = await ctx.pool.connect();
  try {
    for (const log of sortChainLogs(logs)) {
      if (log.removed) {
        continue;
      }
      const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
      if (decoded.kind === "ignored") {
        continue;
      }
      if (await hasBadgeEvent(checkClient, log.transactionHash, log.logIndex)) {
        continue;
      }
      const eventType = badgeEventTypeOf(decoded);
      const blockTime = times.get(log.blockNumber);
      if (eventType === null || blockTime === undefined) {
        continue;
      }
      const signer = signerOf(decoded, await getTransactionSender(ctx.http, log.transactionHash));
      if (signer === null) {
        continue;
      }
      const writeClient = await ctx.pool.connect();
      try {
        await writeClient.query("BEGIN");
        await assertRunToken(writeClient, ctx.getRunToken());
        const stored = await insertBadgeEvent(writeClient, {
          txHash: log.transactionHash,
          logIndex: log.logIndex,
          eventType,
          badgeId: decoded.badgeId,
          signerAddress: signer,
          blockNumber: log.blockNumber,
          blockTime,
        });
        await writeClient.query("COMMIT");
        if (stored) {
          added += 1;
        }
      } catch (error) {
        await writeClient.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        writeClient.release();
      }
    }
  } finally {
    checkClient.release();
  }
  return { added };
}
