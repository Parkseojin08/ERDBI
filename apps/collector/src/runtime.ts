// 수집기 실행 조립(수집기 문서 4.2 시작, 4.5 정합성 확인, 4.6 잠금, 4.7 재연결).
// main.ts가 실제 연결(pg·viem·WebSocket)과 절차로 만들고, 단위 테스트는 가짜로 만든다.
// 서명하지 않고 키를 보관하지 않는다. 노드에서는 읽기(조회·구독)만 한다.
import type { RestoreOutcome } from "./apply/restore-state.ts";
import type { ChainLog } from "./chain/client.ts";
import type { LogSubscription, SubscribeCallbacks } from "./chain/subscribe.ts";
import { hasManualOptions, type ManualOptions } from "./cli.ts";
import type { DbClient } from "./db/pool.ts";
import { RunTokenMismatchError } from "./db/sync-state.ts";
import type { LockConnection } from "./lock/lock.ts";
import { PathCoordinator } from "./pipeline/coordinator.ts";
import { PathDiscardedError, type PendingQueue, throwIfDiscarded } from "./pipeline/queue.ts";
import type { ConsistencyOutcome } from "./sync/consistency.ts";
import type { RecoverOutcome } from "./sync/recovery.ts";
import type { BeginRun } from "./sync/startup.ts";

/** 수집 절차. main.ts가 실제 구현(sync/·apply/·chain/)으로 채운다. */
export interface CollectorSteps {
  /** 4.2의 1·4.6: 잠금을 얻고 새 실행 토큰을 기록한다. */
  beginRun(lock: DbClient): Promise<BeginRun>;
  /** 4.8: 체인 초기화 감지. 초기화됐으면 수집기 데이터를 비운다. */
  checkAndReset(): Promise<{ readonly reset: boolean; readonly reason: string | null }>;
  /** 4.3: logs 구독을 시작한다. */
  subscribe(callbacks: SubscribeCallbacks): LogSubscription;
  /** 4.4: 확인 완료 블록 다음부터 확정 블록까지 누락 복구. */
  recover(signal: AbortSignal): Promise<RecoverOutcome>;
  /** 4.3·4.1: 구독 알림 1건 반영. */
  applyLog(log: ChainLog): Promise<void>;
  /** 4.5: 정합성 확인. */
  checkConsistency(
    pending: PendingQueue<ChainLog>,
    signal: AbortSignal,
  ): Promise<ConsistencyOutcome>;
  /** 4.9: 수동 상태 복구(배지 지정). */
  restoreBadge(badgeId: bigint): Promise<RestoreOutcome>;
  /** 4.9: 이력 재수집(블록 범위). */
  rescan(fromBlock: number, toBlock: number): Promise<{ readonly added: number }>;
  /** 종료 때 잠금을 놓는다. */
  unlock(lock: DbClient): Promise<void>;
}

/** 실행 환경. 시간·연결·종료·출력을 바꿔 끼워 시험한다. */
export interface CollectorRuntimeDeps {
  /** 재연결·잠금 재시도 간격(RECONNECT_INTERVAL). */
  readonly reconnectIntervalMs: number;
  /** 정합성 확인 간격(CONSISTENCY_CHECK_INTERVAL). */
  readonly consistencyCheckIntervalMs: number;
  /** 절차를 만든다. 실행 토큰은 잠금 재획득 때 바뀌므로 함수로 받는다. */
  createSteps(getRunToken: () => string): CollectorSteps;
  /** 잠금 재획득용 새 잠금 전용 연결(아직 맺지 않은 것). */
  createLockConnection(): LockConnection;
  /** 반영용 연결 풀을 닫는다(종료 때). */
  closePool(): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** ms마다 task를 부른다. 돌려준 함수로 멈춘다. */
  every(ms: number, task: () => void): () => void;
  /** 프로세스를 끝낸다. 시험에서는 기록만 하고 돌아온다. */
  exit(code: number): void;
  log(message: string): void;
  error(message: string): void;
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export class CollectorRuntime {
  /** 네 경로의 직렬 처리 순서와 대기 큐(4.2). */
  readonly paths: PathCoordinator<ChainLog>;
  private readonly deps: CollectorRuntimeDeps;
  private readonly steps: CollectorSteps;
  private lock: LockConnection;
  private runToken = "";
  private subscription: LogSubscription | null = null;
  private stopping = false;
  private lockLost = false;
  private cancelConsistencyTimer: (() => void) | null = null;
  private consistencyQueued = false;

  /** lock은 이미 맺은 잠금 전용 연결이다. */
  constructor(deps: CollectorRuntimeDeps, lock: LockConnection) {
    this.deps = deps;
    this.lock = lock;
    this.steps = deps.createSteps(() => this.runToken);
    this.paths = new PathCoordinator<ChainLog>({
      applyLog: async (log, signal) => {
        throwIfDiscarded(signal);
        await this.steps.applyLog(log);
      },
      onError: (error) => this.onPipelineError(error),
      isHalted: () => this.stopping || this.lockLost,
    });
  }

  /** 지금 실행 토큰. */
  get currentRunToken(): string {
    return this.runToken;
  }

  /**
   * 4.2: 잠금·토큰(1) → 시작 경로(2~4와 수동 절차) → 대기 알림 반영(5) → 정합성 타이머.
   * 잠금을 못 얻으면 종료한다.
   */
  async start(manual: ManualOptions): Promise<void> {
    const begun = await this.steps.beginRun(this.lock.db);
    if (!begun.locked) {
      this.deps.error("다른 수집기가 실행 중이다. 종료한다.");
      this.deps.exit(1);
      return;
    }
    this.runToken = begun.runToken;
    this.deps.log(`수집기 시작(실행 토큰 ${begun.runToken})`);
    this.watchLock(this.lock);
    await this.startup(manual);
    if (this.stopping || this.lockLost) {
      // 잠금을 잃었으면 재획득 경로가 타이머를 다시 켠다.
      return;
    }
    this.startConsistencyTimer();
    this.deps.log("평상시 반영 중");
  }

  /** 종료(SIGINT·SIGTERM). 타이머·구독을 멈추고 잠금을 놓은 뒤 연결을 닫는다. */
  async shutdown(): Promise<void> {
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    this.stopConsistencyTimer();
    this.stopSubscription();
    try {
      await this.steps.unlock(this.lock.db);
    } catch {
      // 종료 중 오류는 무시한다.
    }
    await this.deps.closePool().catch(() => undefined);
    await this.lock.end().catch(() => undefined);
  }

  /**
   * 시작 경로와 수동 절차. 직렬 처리 순서의 배타 경로로 실행해,
   * 그동안 온 알림은 쌓아 두었다가 끝난 뒤 도착 순서대로 반영한다(4.2의 5).
   */
  private async startup(manual: ManualOptions): Promise<void> {
    try {
      await this.paths.runExclusive((signal) => this.startupPath(manual, signal));
    } catch (error) {
      if (error instanceof PathDiscardedError) {
        // 시작 중 끊김으로 버렸다. 재연결 경로(또는 잠금 재획득 경로)가 4.2의 2부터 이어간다.
        // 수동 절차(4.9)는 그 경로가 다시 하지 않는다. 평상시 수집은 이어간다.
        this.deps.error("시작 절차를 끊김으로 중단했다. 재연결 경로가 이어간다.");
        if (hasManualOptions(manual)) {
          this.deps.error(
            "수동 절차(--restore-badge·--rescan)는 끝까지 실행하지 않았다. " +
              "완료 로그가 없는 절차는 수집기를 멈추고 같은 옵션으로 다시 실행하라.",
          );
        }
        return;
      }
      throw error;
    }
  }

  private async startupPath(manual: ManualOptions, signal: AbortSignal): Promise<void> {
    await this.resync(signal);
    if (manual.restoreBadgeId !== null) {
      throwIfDiscarded(signal);
      const result = await this.steps.restoreBadge(manual.restoreBadgeId);
      this.deps.log(
        result.restored
          ? `상태 복구 완료: ${manual.restoreBadgeId}번 배지`
          : `상태 복구 불가: ${manual.restoreBadgeId}번 배지(${result.reason})`,
      );
    }
    if (manual.rescanFrom !== null && manual.rescanTo !== null) {
      throwIfDiscarded(signal);
      const result = await this.steps.rescan(manual.rescanFrom, manual.rescanTo);
      this.deps.log(
        `이력 재수집: ${manual.rescanFrom}번부터 ${manual.rescanTo}번까지 ${result.added}건 추가`,
      );
    }
  }

  /**
   * 4.2의 2~4. 시작·재연결(4.7)·잠금 재획득(4.6)이 같이 쓴다.
   * 초기화 확인 → 구독(이때 온 알림은 대기 큐) → 누락 복구. 구독을 복구보다 먼저 건다.
   */
  private async resync(signal: AbortSignal): Promise<void> {
    const reset = await this.steps.checkAndReset();
    if (reset.reset) {
      this.deps.log(`체인 초기화를 감지하고 비웠다: ${reset.reason}`);
    }
    throwIfDiscarded(signal);
    this.startSubscription();
    const recovered = await this.steps.recover(signal);
    this.deps.log(describeRecovery(recovered));
  }

  /** 버린 경로가 아닌 실패. 토큰이 바뀌었으면 잠금 끊김, 아니면 재연결로 넘긴다. */
  private onPipelineError(error: unknown): void {
    if (this.stopping || this.lockLost) {
      return;
    }
    if (error instanceof RunTokenMismatchError) {
      this.deps.error("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
      void this.handleLockLoss();
      return;
    }
    this.deps.error(`처리 실패, 재연결한다: ${describeError(error)}`);
    this.requestReconnect("처리 실패");
  }

  private stopSubscription(): void {
    this.subscription?.stop();
    this.subscription = null;
  }

  /** 구독 시작. 이때 도착한 알림은 배타 경로가 끝날 때까지 대기 큐에 쌓인다(4.2의 3). */
  private startSubscription(): void {
    this.stopSubscription();
    const subscription: LogSubscription = this.steps.subscribe({
      onLog: (log) => this.paths.onLog(log),
      onDisconnect: (reason) => {
        // 이미 바꾸거나 멈춘 구독의 끊김(error 뒤 close 등)은 무시한다.
        if (this.subscription !== subscription || this.stopping || this.lockLost) {
          return;
        }
        this.deps.error(`노드 연결 끊김, 재연결한다: ${reason}`);
        this.requestReconnect(reason);
      },
      onSubscribed: () => {
        this.deps.log("노드 구독 시작");
      },
    });
    this.subscription = subscription;
  }

  /**
   * 재연결(4.7). 쌓아 둔 알림과 진행 중이던 경로를 버리고, 같은 직렬 처리 순서에서
   * 4.2의 2부터 다시 한다. 버린 경로가 실제로 멈춘 뒤에 시작하므로
   * 두 경로가 확인 완료 블록을 동시에 옮기지 않는다.
   */
  private requestReconnect(reason: string, waitFirst = true): void {
    if (this.stopping || this.lockLost) {
      return;
    }
    this.stopSubscription();
    void this.paths
      .restart((signal) => this.reconnect(reason, waitFirst, signal))
      .catch((error: unknown) => this.paths.handleError(error));
  }

  private async reconnect(reason: string, waitFirst: boolean, signal: AbortSignal): Promise<void> {
    let wait = waitFirst;
    for (;;) {
      throwIfDiscarded(signal);
      if (this.stopping || this.lockLost) {
        return;
      }
      if (wait) {
        await this.deps.sleep(this.deps.reconnectIntervalMs);
        throwIfDiscarded(signal);
      }
      wait = true;
      try {
        await this.resync(signal);
        return;
      } catch (error) {
        if (error instanceof PathDiscardedError) {
          throw error;
        }
        if (error instanceof RunTokenMismatchError) {
          this.deps.error("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
          void this.handleLockLoss();
          return;
        }
        this.deps.error(`재연결 실패, 다시 시도한다: ${describeError(error)} (${reason})`);
      }
    }
  }

  /**
   * 잠금 전용 연결의 error·end를 받으면 즉시 멈춘다(4.6). end 없이 error만 와도 멈춘다.
   * 둘 다 오거나 재시도 중에 와도 handleLockLoss의 lockLost 검사로 한 번만 처리한다.
   * 이미 바꾼 연결(재시도에서 버린 연결 등)의 알림은 무시한다.
   */
  private watchLock(connection: LockConnection): void {
    connection.onLost(() => {
      if (this.lock === connection && !this.stopping) {
        void this.handleLockLoss();
      }
    });
  }

  /** 잠금 연결 끊김(4.6). 처리를 멈추고 재연결 간격마다 잠금을 다시 시도한다. */
  private async handleLockLoss(): Promise<void> {
    if (this.lockLost || this.stopping) {
      return;
    }
    this.lockLost = true;
    this.stopSubscription();
    this.stopConsistencyTimer();
    this.paths.discardRunning();
    await this.lock.end().catch(() => undefined);
    this.deps.error("잠금 연결이 끊겼다. 처리를 멈추고 잠금을 다시 시도한다.");
    for (;;) {
      if (this.stopping) {
        return;
      }
      await this.deps.sleep(this.deps.reconnectIntervalMs);
      // 끊긴 연결로는 잠금을 다시 잡을 수 없으므로 새 연결을 맺는다.
      const fresh = this.deps.createLockConnection();
      this.watchLock(fresh);
      try {
        await fresh.connect();
      } catch (error) {
        await fresh.end().catch(() => undefined);
        this.deps.error(`잠금 연결 실패, 다시 시도한다: ${describeError(error)}`);
        continue;
      }
      this.lock = fresh;
      try {
        // 시작(4.2의 1)과 같이 잠금을 얻고 새 실행 토큰을 기록한다(행이 없으면 만든다).
        const begun = await this.steps.beginRun(fresh.db);
        if (!begun.locked) {
          this.deps.error("다른 수집기가 잠금을 잡고 있다. 종료한다.");
          this.deps.exit(1);
          return;
        }
        if (begun.createdRow) {
          this.deps.log("sync_state 행이 없어 새로 만들었다. 0번 블록부터 다시 읽는다");
        }
        this.runToken = begun.runToken;
        this.lockLost = false;
        // 4.2의 2부터는 재연결과 같은 경로로 직렬 처리 순서에 넣는다(재시도 간격은 이미 기다렸다).
        this.requestReconnect("잠금 재획득", false);
        this.startConsistencyTimer();
        this.deps.log("잠금을 다시 얻고 이어간다");
        return;
      } catch (error) {
        // 잠금을 얻은 뒤 토큰 기록이 실패했으면 이 연결이 잠금을 쥐고 있다.
        // 닫아서 놓지 않으면 다음 시도가 자기 잠금을 다른 수집기로 오판해 종료한다.
        // lockLost가 아직 true라 이 연결의 end 알림은 handleLockLoss에서 무시된다.
        await fresh.end().catch(() => undefined);
        this.deps.error(`잠금 재시도 실패, 다시 시도한다: ${describeError(error)}`);
      }
    }
  }

  private startConsistencyTimer(): void {
    this.stopConsistencyTimer();
    this.cancelConsistencyTimer = this.deps.every(this.deps.consistencyCheckIntervalMs, () =>
      this.queueConsistencyCheck(),
    );
  }

  private stopConsistencyTimer(): void {
    this.cancelConsistencyTimer?.();
    this.cancelConsistencyTimer = null;
  }

  /** 정합성 확인(4.5)을 배타 경로로 넣는다. 앞 확인이 아직 처리 순서에 있으면 겹쳐 넣지 않는다. */
  private queueConsistencyCheck(): void {
    if (this.consistencyQueued) {
      return;
    }
    this.consistencyQueued = true;
    void this.paths
      .runExclusive(async (signal) => {
        const outcome = await this.steps.checkConsistency(this.paths.pending, signal);
        if (outcome.reset) {
          this.deps.log(`체인 초기화를 감지하고 비웠다: ${outcome.resetReason}`);
        }
        if (outcome.restoredBadges.length > 0) {
          this.deps.log(`상태 복구: ${outcome.restoredBadges.join(",")}번 배지`);
        }
        if (outcome.reconnectNeeded) {
          // 4.5의 5: 4까지 끝냈으므로 4.7대로 재연결한다.
          this.deps.log(`누락 ${outcome.foundEvents}건을 찾아 재연결한다`);
          this.requestReconnect("정합성 확인 누락");
        }
      })
      .catch((error: unknown) => this.paths.handleError(error))
      .finally(() => {
        this.consistencyQueued = false;
      });
  }
}
