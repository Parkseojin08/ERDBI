// 수집기 시작점. API와 별도 프로세스다.
// 실행: 루트에서 `npm run collector` (먼저 노드·DB·배포 준비, CLAUDE.md 실행 순서).
// 서명하지 않고 키를 보관하지 않는다. 노드에서는 읽기(조회·구독)만 한다.
// 시작·재연결·잠금 재획득·정합성 타이머의 조립은 runtime.ts에 있고, 여기서는 실제 연결로 채운다.
import { restoreBadgeFromChain } from "./apply/restore-state.ts";
import { createHttpChainClient, getChainId, readBadgeView } from "./chain/client.ts";
import { subscribeLogs } from "./chain/subscribe.ts";
import { hasManualOptions, parseArgs } from "./cli.ts";
import { loadCollectorConfig } from "./config.ts";
import { createCollectorPool } from "./db/pool.ts";
import { createPgLockConnection, unlockAdvisory } from "./lock/lock.ts";
import { CollectorRuntime, type CollectorSteps, describeError } from "./runtime.ts";
import { runConsistencyCheck } from "./sync/consistency.ts";
import type { CollectorContext } from "./sync/context.ts";
import { applyLiveLog, recoverToConfirmed } from "./sync/recovery.ts";
import { rescanHistory } from "./sync/rescan-history.ts";
import { beginRun, checkAndResetIfNeeded } from "./sync/startup.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 실제 절차(sync/·apply/·chain/)를 실행 조립에 넘긴다. */
function createCollectorSteps(ctx: CollectorContext): CollectorSteps {
  const { config } = ctx;
  return {
    beginRun: (lock) => beginRun(lock, config),
    checkAndReset: () => checkAndResetIfNeeded(ctx),
    subscribe: (callbacks) =>
      subscribeLogs(config.rpcWsUrl, config.contractAddress, callbacks, config.rpcRequestTimeoutMs),
    recover: (signal) => recoverToConfirmed(ctx, signal),
    applyLog: (log) => applyLiveLog(ctx, log),
    checkConsistency: (pending, signal) => runConsistencyCheck(ctx, pending, signal),
    restoreBadge: (badgeId) =>
      restoreBadgeFromChain(
        ctx.pool,
        { readBadge: (id) => readBadgeView(ctx.http, config.contractAddress, id) },
        badgeId,
        ctx.getRunToken(),
      ),
    rescan: (fromBlock, toBlock) => rescanHistory(ctx, fromBlock, toBlock),
    unlock: (lock) => unlockAdvisory(lock, config.advisoryLockKey),
  };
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
  // 시작 전 오류는 connect·잠금 쿼리 실패로 드러난다. 시작 뒤 끊김은 실행 조립이 맡는다.
  const lock = createPgLockConnection(config.databaseUrl);
  await lock.connect();

  const http = createHttpChainClient(config.rpcHttpUrl, config.rpcRequestTimeoutMs);
  const nodeChainId = await getChainId(http);
  if (nodeChainId !== config.chainId) {
    console.error(`노드의 체인 ID가 ${nodeChainId}이다(설정값 ${config.chainId})`);
    process.exit(1);
  }

  const runtime = new CollectorRuntime(
    {
      reconnectIntervalMs: config.reconnectIntervalMs,
      consistencyCheckIntervalMs: config.consistencyCheckIntervalMs,
      createSteps: (getRunToken) => createCollectorSteps({ pool, http, config, getRunToken }),
      createLockConnection: () => createPgLockConnection(config.databaseUrl),
      closePool: () => pool.end(),
      sleep,
      every: (ms, task) => {
        const timer = setInterval(task, ms);
        return () => clearInterval(timer);
      },
      exit: (code) => process.exit(code),
      log: (message) => console.log(message),
      error: (message) => console.error(message),
    },
    lock,
  );

  process.on("SIGINT", () => {
    void runtime.shutdown().then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void runtime.shutdown().then(() => process.exit(0));
  });

  await runtime.start(manual);
}

await main().catch((error: unknown) => {
  if (error instanceof Error && error.name === "CliError") {
    console.error(error.message);
  } else {
    console.error(`수집기 시작 실패: ${describeError(error)}`);
  }
  process.exit(1);
});
