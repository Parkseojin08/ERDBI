// 처리 순서. 네 경로(구독 반영, 누락 복구, 정합성 확인, 수동 절차)는
// 한 번에 하나씩 처리한다. 다른 경로가 도는 동안 도착한 구독 알림은
// 대기 큐에 쌓았다가 끝난 뒤 도착 순서대로 반영한다.
// 끊김이 오면 진행 중이던 경로와 아직 시작하지 않은 경로를 버린다(6.3).

/** 끊김으로 버려진 경로다. 오류가 아니므로 재연결을 시작하지 않는다. */
export class PathDiscardedError extends Error {
  override readonly name = "PathDiscardedError";
}

/** 버려졌는지 확인한다. 경로 중간 확인 지점에서 부른다. */
export function throwIfDiscarded(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new PathDiscardedError();
  }
}

export class SerialPipeline {
  private tail: Promise<void> = Promise.resolve();
  private discardCount = 0;
  private running: AbortController | null = null;

  /** 앞 작업이 끝나면 실행한다. 앞 작업 실패와 무관하게 순서만 지킨다. */
  run<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const generation = this.discardCount;
    const result = this.tail.then(async () => {
      if (generation !== this.discardCount) {
        throw new PathDiscardedError();
      }
      const controller = new AbortController();
      this.running = controller;
      try {
        return await task(controller.signal);
      } finally {
        if (this.running === controller) {
          this.running = null;
        }
      }
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** 진행 중인 작업과 아직 시작하지 않은 작업을 버린다. */
  discard(): void {
    this.discardCount += 1;
    this.running?.abort();
  }
}

/** 구독 알림 대기 큐. 도착 순서대로 쌓고 비운다. */
export class PendingQueue<T> {
  private items: T[] = [];

  push(item: T): void {
    this.items.push(item);
  }

  get size(): number {
    return this.items.length;
  }

  /** 쌓인 항목을 엿본다(비우지 않는다). 정합성 확인의 누락 판정용이다. */
  toArray(): T[] {
    return [...this.items];
  }

  /** 쌓인 항목을 도착 순서대로 꺼내고 비운다. */
  drain(): T[] {
    const drained = this.items;
    this.items = [];
    return drained;
  }
}

/** 로그 정렬 키. getLogs 결과는 블록 번호, 로그 인덱스 순이다. */
export interface OrderedLog {
  readonly blockNumber: number;
  readonly logIndex: number;
}
/** 블록 번호, 로그 인덱스 순으로 정렬한다(구독 알림은 도착 순 유지). */
export function sortChainLogs<T extends OrderedLog>(logs: readonly T[]): T[] {
  return logs.toSorted(
    (left, right) => left.blockNumber - right.blockNumber || left.logIndex - right.logIndex,
  );
}
