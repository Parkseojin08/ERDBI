// 시작(수집기 문서 6.1): 잠금·토큰, 초기화 감지, 확인 완료 블록 이동.
// 구독 시작·대기 큐 처리는 main.ts가 맡는다(3을 4보다 먼저 해야 빠짐이 없다).
import { detectChainReset } from "@erbdi/shared";
import type { Client } from "pg";
import { type ChainBlockPointer, getBlockHash } from "../chain/client.ts";
import type { CollectorConfig } from "../config.ts";
import {
  assertRunToken,
  getSyncState,
  insertSyncStateInitial,
  updateCheckedBlock,
  updateRunToken,
} from "../db/sync-state.ts";
import { newRunToken, tryAdvisoryLock } from "../lock/lock.ts";
import { throwIfDiscarded } from "../pipeline/queue.ts";
import type { CollectorContext } from "./context.ts";
import { resetCollectorData } from "./reset.ts";

export type BeginRun =
  | { readonly locked: true; readonly runToken: string; readonly firstRun: boolean }
  | { readonly locked: false };

/**
 * 6.1의 1: 잠금 전용 연결로 advisory lock을 얻고 실행 토큰을 기록한다.
 * 못 얻으면 다른 수집기가 실행 중이므로 종료한다.
 * 행이 없으면(첫 실행) 설정값의 체인 ID·컨트랙트 주소로 만들고 두 블록은 비운다.
 */
export async function beginRun(lockClient: Client, config: CollectorConfig): Promise<BeginRun> {
  const locked = await tryAdvisoryLock(lockClient, config.advisoryLockKey);
  if (!locked) {
    return { locked: false };
  }
  const runToken = newRunToken();
  const state = await getSyncState(lockClient);
  if (state === null) {
    await insertSyncStateInitial(lockClient, {
      chainId: config.chainId,
      contractAddress: config.contractAddress,
      runToken,
    });
    return { locked: true, runToken, firstRun: true };
  }
  await updateRunToken(lockClient, runToken);
  return { locked: true, runToken, firstRun: false };
}

/**
 * 6.1의 2·6.2의 2(정합성 확인 첫 단계)·6.3 재연결의 첫 단계: 체인 초기화 감지.
 * 초기화됐으면 7.1 범위를 한 트랜잭션으로 비운다.
 */
export async function checkAndResetIfNeeded(
  ctx: CollectorContext,
): Promise<{ readonly reset: boolean; readonly reason: string | null }> {
  const client = await ctx.pool.connect();
  try {
    const state = await getSyncState(client);
    if (state === null) {
      return { reset: false, reason: null };
    }
    const reason = await detectChainReset(
      state,
      { chainId: ctx.config.chainId, contractAddress: ctx.config.contractAddress },
      (blockNumber) => getBlockHash(ctx.http, blockNumber),
    );
    if (reason === null) {
      return { reset: false, reason: null };
    }
    await resetCollectorData(ctx.pool, ctx.getRunToken(), {
      chainId: ctx.config.chainId,
      contractAddress: ctx.config.contractAddress,
    });
    return { reset: true, reason };
  } finally {
    client.release();
  }
}

/** 확인 완료 블록을 끝 블록의 번호·해시로 옮긴다(이벤트가 없는 블록도 해시가 있다). */
export async function advanceCheckedTo(
  ctx: CollectorContext,
  endBlock: ChainBlockPointer,
  signal?: AbortSignal,
): Promise<void> {
  throwIfDiscarded(signal);
  const client = await ctx.pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, ctx.getRunToken());
    throwIfDiscarded(signal);
    await updateCheckedBlock(client, endBlock.number, endBlock.hash);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
