// 수집기 시작점. API와 별도 프로세스다.
// 실행: 루트에서 `npm run collector` (먼저 노드·DB·배포 준비, CLAUDE.md 실행 순서).
// 서명하지 않고 키를 보관하지 않는다. 노드에서는 읽기(조회·구독)만 한다.
import { Client, Pool } from "pg";
import type { PublicClient } from "viem";
import { applyChainLog, RunTokenMismatchError } from "./apply/apply-event.ts";
import { restoreBadgeFromChain } from "./apply/restore-state.ts";
import {
  type ChainLog,
  createHttpChainClient,
  getBlockTime,
  getChainId,
  readBadgeView,
} from "./chain/client.ts";
import { type LogSubscription, subscribeLogs } from "./chain/subscribe.ts";
import { hasManualOptions, parseArgs, type ManualOptions } from "./cli.ts";
import { loadCollectorConfig, type CollectorConfig } from "./config.ts";
import { createCollectorPool } from "./db/pool.ts";
import { updateRunToken } from "./db/sync-state.ts";
import { newRunToken, tryAdvisoryLock, unlockAdvisory } from "./lock/lock.ts";
import { PendingQueue, SerialPipeline } from "./pipeline/queue.ts";
import { runConsistencyCheck } from "./sync/consistency.ts";
import type { CollectorContext } from "./sync/context.ts";
import { recoverToConfirmed } from "./sync/recovery.ts";
import { rescanHistory } from "./sync/rescan-history.ts";
import { beginRun, checkAndResetIfNeeded } from "./sync/startup.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Collector {
  readonly config: CollectorConfig;
  readonly pool: Pool;
  lockClient: Client;
  readonly http: PublicClient;
  readonly ctx: CollectorContext;
  runToken: string;
  subscription: LogSubscription | null;
  pipeline: SerialPipeline;
  pending: PendingQueue<ChainLog>;
  suspended: boolean;
  stopping: boolean;
  lockLost: boolean;
  reconnecting: boolean;
  consistencyTimer: NodeJS.Timeout | null;
}

async function applySubscriptionLog(collector: Collector, log: ChainLog): Promise<void> {
  const blockTime =
    log.blockTimestamp ?? (await getBlockTime(collector.http, log.blockNumber));
  if (blockTime === null) {
    throw new Error(`블록이 없다: ${log.blockNumber}`);
  }
  const outcome = await applyChainLog(collector.pool, collector.runToken, log, blockTime);
  if (outcome.result === "applied-needs-restore") {
    await restoreBadgeFromChain(
      collector.pool,
      {
        readBadge: (badgeId) =>
          readBadgeView(collector.http, collector.config.contractAddress, badgeId),
      },
      outcome.badgeId,
      collector.runToken,
    );
  }
}

/** 구독 알림 처리. 다른 경로가 도는 동안에는 대기 큐에 쌓는다. */
function onSubscriptionLog(collector: Collector, log: ChainLog): void {
  if (collector.suspended || collector.stopping || collector.lockLost) {
    collector.pending.push(log);
    return;
  }
  void collector.pipeline
    .run(() => applySubscriptionLog(collector, log))
    .catch((error: unknown) => onPipelineError(collector, error));
}

function onPipelineError(collector: Collector, error: unknown): void {
  if (collector.stopping || collector.lockLost) {
    return;
  }
  if (error instanceof RunTokenMismatchError) {
    console.error("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
    void handleLockLoss(collector);
    return;
  }
  console.error(`처리 실패, 재연결한다: ${describeError(error)}`);
  void reconnect(collector, "처리 실패");
}

/** 네 경로를 한 번에 하나씩 실행한다. 그동안 온 알림은 끝난 뒤 도착 순서대로 반영한다. */
async function runExclusive(collector: Collector, task: () => Promise<void>): Promise<void> {
  collector.suspended = true;
  try {
    await collector.pipeline.run(task);
  } finally {
    collector.suspended = false;
    await drainPending(collector);
  }
}

async function drainPending(collector: Collector): Promise<void> {
  const logs = collector.pending.drain();
  for (const log of logs) {
    if (collector.stopping || collector.lockLost) {
      collector.pending.push(log);
      return;
    }
    try {
      await collector.pipeline.run(() => applySubscriptionLog(collector, log));
    } catch (error) {
      onPipelineError(collector, error);
      return;
    }
  }
}

function stopSubscription(collector: Collector): void {
  collector.subscription?.stop();
  collector.subscription = null;
}

/** 구독 시작. 이때 도착한 알림은 반영하지 않고 대기 큐에 쌓는다(7.1의 3). */
function startSubscription(collector: Collector): void {
  stopSubscription(collector);
  collector.subscription = subscribeLogs(
    collector.config.rpcWsUrl,
    collector.config.contractAddress,
    {
      onLog: (log) => onSubscriptionLog(collector, log),
      onDisconnect: (reason) => {
        if (collector.stopping || collector.lockLost || collector.reconnecting) {
          return;
        }
        console.error(`노드 연결 끊김, 재연결한다: ${reason}`);
        void reconnect(collector, reason);
      },
      onSubscribed: () => {
        console.log("노드 구독 시작");
      },
    },
    collector.config.rpcRequestTimeoutMs,
  );
}

/**
 * 재연결(7.3). 쌓아 둔 알림과 진행 중이던 경로는 버리고
 * 7.1의 2부터 다시 한다(초기화 확인 → 재구독 → 누락 복구).
 */
async function reconnect(collector: Collector, reason: string): Promise<void> {
  if (collector.reconnecting || collector.stopping || collector.lockLost) {
    return;
  }
  collector.reconnecting = true;
  collector.suspended = true;
  try {
    stopSubscription(collector);
    collector.pending.drain();
    for (;;) {
      if (collector.stopping || collector.lockLost) {
        return;
      }
      await sleep(collector.config.reconnectIntervalMs);
      try {
        const reset = await checkAndResetIfNeeded(collector.ctx);
        if (reset.reset) {
          console.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
        }
        startSubscription(collector);
        const recovered = await recoverToConfirmed(collector.ctx);
        console.log(
          `누락 복구: ${recovered.fromBlock}번부터 ${recovered.toBlock}번까지 ` +
            `반영 ${recovered.applied}건, 건너뜀 ${recovered.skipped}건`,
        );
        return;
      } catch (error) {
        if (error instanceof RunTokenMismatchError) {
          console.error("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
          void handleLockLoss(collector);
          return;
        }
        console.error(`재연결 실패, 다시 시도한다: ${describeError(error)} (${reason})`);
      }
    }
  } finally {
    collector.reconnecting = false;
    collector.suspended = false;
    await drainPending(collector);
  }
}

/** 잠금 연결 끊김(7.4). 처리를 멈추고 1초 간격으로 잠금을 다시 시도한다. */
async function handleLockLoss(collector: Collector): Promise<void> {
  if (collector.lockLost || collector.stopping) {
    return;
  }
  collector.lockLost = true;
  collector.suspended = true;
  stopSubscription(collector);
  stopConsistencyTimer(collector);
  await collector.lockClient.end().catch(() => undefined);
  console.error("잠금 연결이 끊겼다. 처리를 멈추고 잠금을 다시 시도한다.");
  for (;;) {
    if (collector.stopping) {
      return;
    }
    await sleep(collector.config.reconnectIntervalMs);
    // 끊긴 연결로는 잠금을 다시 잡을 수 없으므로 새 연결을 맺는다.
    const fresh = new Client({ connectionString: collector.config.databaseUrl });
    fresh.on("error", () => {
      // 서버 쪽 끊김은 error(57P01)와 end가 온다. end에서 이어간다.
    });
    fresh.on("end", () => {
      if (!collector.stopping) {
        void handleLockLoss(collector);
      }
    });
    try {
      await fresh.connect();
    } catch (error) {
      await fresh.end().catch(() => undefined);
      console.error(`잠금 연결 실패, 다시 시도한다: ${describeError(error)}`);
      continue;
    }
    collector.lockClient = fresh;
    try {
      const locked = await tryAdvisoryLock(collector.lockClient, collector.config.advisoryLockKey);
      if (!locked) {
        console.error("다른 수집기가 잠금을 잡고 있다. 종료한다.");
        process.exit(1);
      }
      const runToken = newRunToken();
      await updateRunToken(collector.lockClient, runToken);
      collector.runToken = runToken;
      collector.lockLost = false;
      collector.suspended = false;
      const reset = await checkAndResetIfNeeded(collector.ctx);
      if (reset.reset) {
        console.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
      }
      startSubscription(collector);
      await runExclusive(collector, async () => {
        await recoverToConfirmed(collector.ctx);
      });
      startConsistencyTimer(collector);
      console.log("잠금을 다시 얻고 이어간다");
      return;
    } catch (error) {
      console.error(`잠금 재시도 실패, 다시 시도한다: ${describeError(error)}`);
    }
  }
}

function startConsistencyTimer(collector: Collector): void {
  stopConsistencyTimer(collector);
  collector.consistencyTimer = setInterval(() => {
    void runExclusive(collector, async () => {
      const outcome = await runConsistencyCheck(collector.ctx, collector.pending);
      if (outcome.reset) {
        console.log(`체인 초기화를 감지하고 비웠다: ${outcome.resetReason}`);
      }
      if (outcome.restoredBadges.length > 0) {
        console.log(`상태 복구: ${outcome.restoredBadges.join(",")}번 배지`);
      }
      if (outcome.reconnectNeeded) {
        console.log(`누락 ${outcome.foundEvents}건을 찾아 재연결한다`);
        await reconnect(collector, "정합성 확인 누락");
      }
    }).catch((error: unknown) => onPipelineError(collector, error));
  }, collector.config.consistencyCheckIntervalMs);
}

function stopConsistencyTimer(collector: Collector): void {
  if (collector.consistencyTimer !== null) {
    clearInterval(collector.consistencyTimer);
    collector.consistencyTimer = null;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function shutdown(collector: Collector): Promise<void> {
  if (collector.stopping) {
    return;
  }
  collector.stopping = true;
  stopConsistencyTimer(collector);
  stopSubscription(collector);
  try {
    await unlockAdvisory(collector.lockClient, collector.config.advisoryLockKey);
  } catch {
    // 종료 중 오류는 무시한다.
  }
  await collector.pool.end().catch(() => undefined);
  await collector.lockClient.end().catch(() => undefined);
}

/** 7.1 시작. 구독을 복구보다 먼저 시작한다(사이에 생긴 이벤트가 빠지지 않게). */
async function startup(collector: Collector, manual: ManualOptions): Promise<void> {
  const reset = await checkAndResetIfNeeded(collector.ctx);
  if (reset.reset) {
    console.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
  }
  collector.suspended = true;
  startSubscription(collector);
  try {
    const recovered = await recoverToConfirmed(collector.ctx);
    console.log(
      `누락 복구: ${recovered.fromBlock}번부터 ${recovered.toBlock}번까지 ` +
        `반영 ${recovered.applied}건, 건너뜀 ${recovered.skipped}건`,
    );
    if (manual.restoreBadgeId !== null) {
      const result = await restoreBadgeFromChain(
        collector.pool,
        {
          readBadge: (badgeId) =>
            readBadgeView(collector.http, collector.config.contractAddress, badgeId),
        },
        manual.restoreBadgeId,
        collector.runToken,
      );
      console.log(
        result.restored
          ? `상태 복구 완료: ${manual.restoreBadgeId}번 배지`
          : `상태 복구 불가: ${manual.restoreBadgeId}번 배지(${result.reason})`,
      );
    }
    if (manual.rescanFrom !== null && manual.rescanTo !== null) {
      const result = await rescanHistory(collector.ctx, manual.rescanFrom, manual.rescanTo);
      console.log(
        `이력 재수집: ${manual.rescanFrom}번부터 ${manual.rescanTo}번까지 ${result.added}건 추가`,
      );
    }
  } finally {
    collector.suspended = false;
  }
  await drainPending(collector);
}

async function main(): Promise<void> {
  const manual = parseArgs(process.argv.slice(2));
  const config = loadCollectorConfig(process.env);
  if (hasManualOptions(manual)) {
    console.log("수동 절차로 시작한다(평상시 전에 실행)");
  }

  const pool = createCollectorPool(config.databaseUrl, (error) =>
    console.error(`쉬는 연결 오류: ${error.message}`),
  );
  const lockClient = new Client({ connectionString: config.databaseUrl });
  lockClient.on("error", () => {
    // 7.4: 서버 쪽 끊김은 error(57P01)와 end가 온다. end에서 이어간다.
  });
  await lockClient.connect();

  const http = createHttpChainClient(config.rpcHttpUrl, config.rpcRequestTimeoutMs);
  const nodeChainId = await getChainId(http);
  if (nodeChainId !== config.chainId) {
    console.error(`노드의 체인 ID가 ${nodeChainId}이다(설정값 ${config.chainId})`);
    process.exit(1);
  }

  const begun = await beginRun(lockClient, config);
  if (!begun.locked) {
    console.error("다른 수집기가 실행 중이다. 종료한다.");
    process.exit(1);
  }
  console.log(`수집기 시작(실행 토큰 ${begun.runToken})`);

  const collector: Collector = {
    config,
    pool,
    lockClient,
    http,
    ctx: {
      pool,
      http,
      config,
      getRunToken: () => collector.runToken,
    },
    runToken: begun.runToken,
    subscription: null,
    pipeline: new SerialPipeline(),
    pending: new PendingQueue(),
    suspended: false,
    stopping: false,
    lockLost: false,
    reconnecting: false,
    consistencyTimer: null,
  };
  lockClient.on("end", () => {
    if (!collector.stopping) {
      void handleLockLoss(collector);
    }
  });

  process.on("SIGINT", () => {
    void shutdown(collector).then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void shutdown(collector).then(() => process.exit(0));
  });

  await startup(collector, manual);
  startConsistencyTimer(collector);
  console.log("평상시 반영 중");
}

await main().catch((error: unknown) => {
  if (error instanceof Error && error.name === "CliError") {
    console.error(error.message);
  } else {
    console.error(`수집기 시작 실패: ${describeError(error)}`);
  }
  process.exit(1);
});
