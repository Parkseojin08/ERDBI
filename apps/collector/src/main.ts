// 수집기 시작점. API와 별도 프로세스다.
// 실행: 루트에서 `npm run collector` (먼저 노드·DB·배포 준비, CLAUDE.md 실행 순서).
// 서명하지 않고 키를 보관하지 않는다. 노드에서는 읽기(조회·구독)만 한다.
import { Client, type Pool } from "pg";
import type { PublicClient } from "viem";
import { restoreBadgeFromChain } from "./apply/restore-state.ts";
import { type ChainLog, createHttpChainClient, getChainId, readBadgeView } from "./chain/client.ts";
import { type LogSubscription, subscribeLogs } from "./chain/subscribe.ts";
import { hasManualOptions, type ManualOptions, parseArgs } from "./cli.ts";
import { type CollectorConfig, loadCollectorConfig } from "./config.ts";
import { createCollectorPool } from "./db/pool.ts";
import { RunTokenMismatchError } from "./db/sync-state.ts";
import { unlockAdvisory } from "./lock/lock.ts";
import { PathCoordinator } from "./pipeline/coordinator.ts";
import { PathDiscardedError, throwIfDiscarded } from "./pipeline/queue.ts";
import { runConsistencyCheck } from "./sync/consistency.ts";
import type { CollectorContext } from "./sync/context.ts";
import { applyLiveLog, type RecoverOutcome, recoverToConfirmed } from "./sync/recovery.ts";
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
  /** 네 경로의 직렬 처리 순서와 대기 큐(6절, 6.3). */
  readonly paths: PathCoordinator<ChainLog>;
  stopping: boolean;
  lockLost: boolean;
  consistencyTimer: NodeJS.Timeout | null;
  consistencyQueued: boolean;
}

async function applySubscriptionLog(
  collector: Collector,
  log: ChainLog,
  signal: AbortSignal,
): Promise<void> {
  throwIfDiscarded(signal);
  await applyLiveLog(collector.ctx, log);
}

/** 버린 경로가 아닌 실패. 토큰이 바뀌었으면 잠금 끊김, 아니면 재연결로 넘긴다. */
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
  requestReconnect(collector, "처리 실패");
}

function stopSubscription(collector: Collector): void {
  collector.subscription?.stop();
  collector.subscription = null;
}

/** 구독 시작. 이때 도착한 알림은 반영하지 않고 대기 큐에 쌓는다(6.1의 3). */
function startSubscription(collector: Collector): void {
  stopSubscription(collector);
  const subscription: LogSubscription = subscribeLogs(
    collector.config.rpcWsUrl,
    collector.config.contractAddress,
    {
      onLog: (log) => collector.paths.onLog(log),
      onDisconnect: (reason) => {
        // 이미 바꾸거나 멈춘 구독의 끊김(error 뒤 close 등)은 무시한다.
        if (collector.subscription !== subscription || collector.stopping || collector.lockLost) {
          return;
        }
        console.error(`노드 연결 끊김, 재연결한다: ${reason}`);
        requestReconnect(collector, reason);
      },
      onSubscribed: () => {
        console.log("노드 구독 시작");
      },
    },
    collector.config.rpcRequestTimeoutMs,
  );
  collector.subscription = subscription;
}

/**
 * 재연결(6.3). 쌓아 둔 알림과 진행 중이던 경로를 버리고, 같은 직렬 처리 순서에서
 * 6.1의 2부터 다시 한다(초기화 확인 → 재구독 → 누락 복구).
 * 버린 경로가 실제로 멈춘 뒤에 시작하므로 두 경로가 확인 완료 블록을 동시에 옮기지 않는다.
 */
function requestReconnect(collector: Collector, reason: string, waitFirst = true): void {
  if (collector.stopping || collector.lockLost) {
    return;
  }
  stopSubscription(collector);
  void collector.paths
    .restart((signal) => reconnect(collector, reason, waitFirst, signal))
    .catch((error: unknown) => collector.paths.handleError(error));
}

async function reconnect(
  collector: Collector,
  reason: string,
  waitFirst: boolean,
  signal: AbortSignal,
): Promise<void> {
  let wait = waitFirst;
  for (;;) {
    throwIfDiscarded(signal);
    if (collector.stopping || collector.lockLost) {
      return;
    }
    if (wait) {
      await sleep(collector.config.reconnectIntervalMs);
      throwIfDiscarded(signal);
    }
    wait = true;
    try {
      const reset = await checkAndResetIfNeeded(collector.ctx);
      throwIfDiscarded(signal);
      if (reset.reset) {
        console.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
      }
      startSubscription(collector);
      const recovered = await recoverToConfirmed(collector.ctx, signal);
      console.log(describeRecovery(recovered));
      return;
    } catch (error) {
      if (error instanceof PathDiscardedError) {
        throw error;
      }
      if (error instanceof RunTokenMismatchError) {
        console.error("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
        void handleLockLoss(collector);
        return;
      }
      console.error(`재연결 실패, 다시 시도한다: ${describeError(error)} (${reason})`);
    }
  }
}

/**
 * 잠금 전용 연결의 error·end를 받으면 즉시 멈춘다(6.4의 1). end 없이 error만 와도 멈춘다.
 * 둘 다 오거나 재시도 중에 와도 handleLockLoss의 lockLost 검사로 한 번만 처리한다.
 * 이미 바꾼 연결(재시도에서 버린 연결 등)의 알림은 무시한다.
 */
function watchLockClient(collector: Collector, client: Client): void {
  const onLost = (): void => {
    if (collector.lockClient === client && !collector.stopping) {
      void handleLockLoss(collector);
    }
  };
  client.on("error", onLost);
  client.on("end", onLost);
}

/** 잠금 연결 끊김(6.4). 처리를 멈추고 1초 간격으로 잠금을 다시 시도한다. */
async function handleLockLoss(collector: Collector): Promise<void> {
  if (collector.lockLost || collector.stopping) {
    return;
  }
  collector.lockLost = true;
  stopSubscription(collector);
  stopConsistencyTimer(collector);
  collector.paths.discardRunning();
  await collector.lockClient.end().catch(() => undefined);
  console.error("잠금 연결이 끊겼다. 처리를 멈추고 잠금을 다시 시도한다.");
  for (;;) {
    if (collector.stopping) {
      return;
    }
    await sleep(collector.config.reconnectIntervalMs);
    // 끊긴 연결로는 잠금을 다시 잡을 수 없으므로 새 연결을 맺는다.
    const fresh = new Client({ connectionString: collector.config.databaseUrl });
    watchLockClient(collector, fresh);
    try {
      await fresh.connect();
    } catch (error) {
      await fresh.end().catch(() => undefined);
      console.error(`잠금 연결 실패, 다시 시도한다: ${describeError(error)}`);
      continue;
    }
    collector.lockClient = fresh;
    try {
      // 6.4의 2: 시작(6.1의 1)과 같이 잠금을 얻고 새 실행 토큰을 기록한다(행이 없으면 만든다).
      const begun = await beginRun(collector.lockClient, collector.config);
      if (!begun.locked) {
        console.error("다른 수집기가 잠금을 잡고 있다. 종료한다.");
        process.exit(1);
      }
      if (begun.createdRow) {
        console.log("sync_state 행이 없어 새로 만들었다. 0번 블록부터 다시 읽는다");
      }
      collector.runToken = begun.runToken;
      collector.lockLost = false;
      // 6.1의 2부터는 재연결과 같은 경로로 직렬 처리 순서에 넣는다(재시도 간격은 이미 기다렸다).
      requestReconnect(collector, "잠금 재획득", false);
      startConsistencyTimer(collector);
      console.log("잠금을 다시 얻고 이어간다");
      return;
    } catch (error) {
      // 잠금을 얻은 뒤 토큰 기록이 실패했으면 이 연결이 잠금을 쥐고 있다.
      // 닫아서 놓지 않으면 다음 시도가 자기 잠금을 다른 수집기로 오판해 종료한다.
      // lockLost가 아직 true라 이 연결의 end 알림은 handleLockLoss에서 무시된다.
      await fresh.end().catch(() => undefined);
      console.error(`잠금 재시도 실패, 다시 시도한다: ${describeError(error)}`);
    }
  }
}

function startConsistencyTimer(collector: Collector): void {
  stopConsistencyTimer(collector);
  collector.consistencyTimer = setInterval(() => {
    // 앞 정합성 확인이 아직 처리 순서에 있으면 겹쳐 넣지 않는다.
    if (collector.consistencyQueued) {
      return;
    }
    collector.consistencyQueued = true;
    void collector.paths
      .runExclusive(async (signal) => {
        const outcome = await runConsistencyCheck(collector.ctx, collector.paths.pending, signal);
        if (outcome.reset) {
          console.log(`체인 초기화를 감지하고 비웠다: ${outcome.resetReason}`);
        }
        if (outcome.restoredBadges.length > 0) {
          console.log(`상태 복구: ${outcome.restoredBadges.join(",")}번 배지`);
        }
        if (outcome.reconnectNeeded) {
          // 6.2의 5: 4까지 끝냈으므로 6.3대로 재연결한다.
          console.log(`누락 ${outcome.foundEvents}건을 찾아 재연결한다`);
          requestReconnect(collector, "정합성 확인 누락");
        }
      })
      .catch((error: unknown) => collector.paths.handleError(error))
      .finally(() => {
        collector.consistencyQueued = false;
      });
  }, collector.config.consistencyCheckIntervalMs);
}

function stopConsistencyTimer(collector: Collector): void {
  if (collector.consistencyTimer !== null) {
    clearInterval(collector.consistencyTimer);
    collector.consistencyTimer = null;
  }
}

/** 누락 복구 로그. 범위는 getLogs로 실제 읽은 블록이다. */
function describeRecovery(recovered: RecoverOutcome): string {
  if (recovered.toBlock < recovered.fromBlock) {
    return `누락 복구: 읽을 새 확정 블록이 없다(${recovered.fromBlock}번부터 읽을 차례)`;
  }
  return (
    `누락 복구: ${recovered.fromBlock}번부터 ${recovered.toBlock}번까지 읽고 ` +
    `반영 ${recovered.applied}건, 건너뜀 ${recovered.skipped}건`
  );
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

/**
 * 시작(6.1의 2~4)과 수동 절차. 직렬 처리 순서의 배타 경로로 실행해,
 * 그동안 온 알림은 쌓아 두었다가 끝난 뒤 도착 순서대로 반영한다(6.1의 5).
 * 구독을 복구보다 먼저 시작한다(사이에 생긴 이벤트가 빠지지 않게).
 */
async function startupPath(
  collector: Collector,
  manual: ManualOptions,
  signal: AbortSignal,
): Promise<void> {
  const reset = await checkAndResetIfNeeded(collector.ctx);
  if (reset.reset) {
    console.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
  }
  throwIfDiscarded(signal);
  startSubscription(collector);
  const recovered = await recoverToConfirmed(collector.ctx, signal);
  console.log(describeRecovery(recovered));
  if (manual.restoreBadgeId !== null) {
    throwIfDiscarded(signal);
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
    throwIfDiscarded(signal);
    const result = await rescanHistory(collector.ctx, manual.rescanFrom, manual.rescanTo);
    console.log(
      `이력 재수집: ${manual.rescanFrom}번부터 ${manual.rescanTo}번까지 ${result.added}건 추가`,
    );
  }
}

async function startup(collector: Collector, manual: ManualOptions): Promise<void> {
  try {
    await collector.paths.runExclusive((signal) => startupPath(collector, manual, signal));
  } catch (error) {
    if (error instanceof PathDiscardedError) {
      // 시작 중 끊김으로 버렸다. 재연결 경로가 6.1의 2부터 이어간다.
      // 수동 절차(7.2)는 재연결 경로가 다시 하지 않는다. 평상시 수집은 이어간다.
      console.error("시작 절차를 끊김으로 중단했다. 재연결 경로가 이어간다.");
      if (hasManualOptions(manual)) {
        console.error(
          "수동 절차(--restore-badge·--rescan)는 끝까지 실행하지 않았다. " +
            "완료 로그가 없는 절차는 수집기를 멈추고 같은 옵션으로 다시 실행하라.",
        );
      }
      return;
    }
    throw error;
  }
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
  // 시작 전(수집기 객체를 만들기 전) 오류는 connect·잠금 쿼리 실패로 드러난다.
  // error 수신자가 없으면 프로세스가 죽으므로 비워 둔다. 시작 뒤는 watchLockClient가 맡는다.
  lockClient.on("error", () => undefined);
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
    paths: new PathCoordinator<ChainLog>({
      applyLog: (log, signal) => applySubscriptionLog(collector, log, signal),
      onError: (error) => onPipelineError(collector, error),
      isHalted: () => collector.stopping || collector.lockLost,
    }),
    stopping: false,
    lockLost: false,
    consistencyTimer: null,
    consistencyQueued: false,
  };
  watchLockClient(collector, lockClient);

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
