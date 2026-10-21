// 경로 조정(6절, 6.3). 구독 반영·누락 복구·정합성 확인·수동 절차를 하나의 직렬 처리 순서에 넣는다.
// - 구독 반영 외 경로(배타 경로)가 처리 순서에 있는 동안 온 알림은 대기 큐에 쌓고,
//   배타 경로가 모두 끝나면 도착 순서대로 처리 순서에 넣는다.
// - 끊김이 오면 진행 중이던 경로·아직 시작하지 않은 경로·쌓아 둔 알림을 버리고
//   재연결 경로를 같은 처리 순서에 넣는다. 재연결은 버린 경로가 실제로 멈춘 뒤 시작한다.
import { PathDiscardedError, PendingQueue, SerialPipeline } from "./queue.ts";

export interface PathCoordinatorHooks<L> {
  /** 구독 알림 1개를 반영한다. */
  applyLog(log: L, signal: AbortSignal): Promise<void>;
  /** 버린 경로가 아닌 실패. */
  onError(error: unknown): void;
  /** 종료 중이거나 잠금을 잃어 처리를 멈춘 상태인지. 이때 온 알림은 쌓아 둔다. */
  isHalted(): boolean;
}

export class PathCoordinator<L> {
  readonly pending = new PendingQueue<L>();
  private readonly pipeline = new SerialPipeline();
  private exclusiveCount = 0;
  private readonly hooks: PathCoordinatorHooks<L>;

  constructor(hooks: PathCoordinatorHooks<L>) {
    this.hooks = hooks;
  }

  /** 알림을 쌓아 두는 중인지(배타 경로가 처리 순서에 있거나 처리를 멈춤). */
  get suspended(): boolean {
    return this.exclusiveCount > 0 || this.hooks.isHalted();
  }

  /** 구독 알림. 쌓아 두는 중이면 대기 큐에, 아니면 처리 순서에 넣는다. */
  onLog(log: L): void {
    if (this.suspended) {
      this.pending.push(log);
      return;
    }
    this.enqueueLog(log);
  }

  /**
   * 배타 경로를 처리 순서에 넣는다. 처리 순서에 있는 동안 온 알림은 쌓아 두고,
   * 배타 경로가 모두 끝나면 도착 순서대로 처리 순서에 넣는다.
   * 버려지면 PathDiscardedError로 끝난다.
   */
  runExclusive<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.exclusiveCount += 1;
    return this.pipeline.run(task).finally(() => {
      this.exclusiveCount -= 1;
      if (!this.suspended) {
        this.drainPending();
      }
    });
  }

  /**
   * 끊김(6.3). 진행 중이던 경로와 아직 시작하지 않은 경로, 쌓아 둔 알림을 버리고
   * 재연결 경로를 처리 순서에 넣는다.
   */
  restart(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
    // 버린 경로의 마무리는 나중 차례에 돌므로, 재연결 경로가 먼저 배타 경로로 잡혀
    // 그 사이에 온 알림은 계속 쌓인다.
    this.pipeline.discard();
    this.pending.drain();
    return this.runExclusive(task);
  }

  /** 처리를 멈춘다(잠금 끊김). 진행 중이던 경로와 아직 시작하지 않은 경로를 버린다. */
  discardRunning(): void {
    this.pipeline.discard();
  }

  /** 버린 경로가 아니면 실패 처리로 넘긴다. */
  handleError(error: unknown): void {
    if (error instanceof PathDiscardedError) {
      return;
    }
    this.hooks.onError(error);
  }

  private enqueueLog(log: L): void {
    void this.pipeline
      .run((signal) => this.hooks.applyLog(log, signal))
      .catch((error: unknown) => this.handleError(error));
  }

  /** 쌓아 둔 알림을 도착 순서대로 처리 순서에 넣는다(한 번에 넣어 뒤에 온 알림이 앞서지 않게). */
  private drainPending(): void {
    for (const log of this.pending.drain()) {
      this.enqueueLog(log);
    }
  }
}
