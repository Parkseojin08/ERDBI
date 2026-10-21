// 경로 조정(6절, 6.3)을 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import { PathCoordinator } from "./coordinator.ts";
import { PathDiscardedError, throwIfDiscarded } from "./queue.ts";

interface HarnessState {
  readonly events: string[];
  readonly errors: unknown[];
  failOn: string | null;
  halted: boolean;
  onErrorHook: ((error: unknown) => void) | null;
}

interface Harness extends HarnessState {
  readonly paths: PathCoordinator<string>;
}

function createHarness(): Harness {
  const state: HarnessState = {
    events: [],
    errors: [],
    failOn: null,
    halted: false,
    onErrorHook: null,
  };
  const paths = new PathCoordinator<string>({
    applyLog: async (log, signal) => {
      throwIfDiscarded(signal);
      await Promise.resolve();
      if (log === state.failOn) {
        throw new Error(`반영 실패 ${log}`);
      }
      state.events.push(`log:${log}`);
    },
    onError: (error) => {
      state.errors.push(error);
      state.onErrorHook?.(error);
    },
    isHalted: () => state.halted,
  });
  return Object.assign(state, { paths });
}

/** 처리 순서가 빌 때까지 기다린다. */
async function settle(paths: PathCoordinator<string>): Promise<void> {
  await paths.runExclusive(async () => undefined).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("PathCoordinator", () => {
  test("배타 경로 동안 온 알림은 쌓았다가 끝난 뒤 도착 순서대로 반영하고, 뒤에 온 알림은 그 뒤다", async () => {
    const { paths, events } = createHarness();
    const gate = Promise.withResolvers<void>();
    const exclusive = paths.runExclusive(async () => {
      events.push("exclusive:start");
      await gate.promise;
      events.push("exclusive:end");
    });
    paths.onLog("a");
    paths.onLog("b");
    expect(paths.suspended).toBe(true);
    expect(paths.pending.toArray()).toEqual(["a", "b"]);
    gate.resolve();
    await exclusive;
    // 쌓인 알림이 처리 순서에 들어간 뒤 새 알림이 온다.
    paths.onLog("c");
    await settle(paths);
    expect(events).toEqual(["exclusive:start", "exclusive:end", "log:a", "log:b", "log:c"]);
  });

  test("재시작은 진행 중 경로를 버리고, 그 경로가 멈춘 뒤에 시작해 겹치지 않는다", async () => {
    const { paths, events } = createHarness();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let running = 0;
    let maxRunning = 0;
    const enter = () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
    };
    const leave = () => {
      running -= 1;
    };

    // 정합성 확인처럼 오래 도는 경로. 확인 지점에서만 버려짐을 알아챈다.
    const consistency = paths.runExclusive(async (signal) => {
      enter();
      events.push("consistency:start");
      started.resolve();
      await release.promise;
      try {
        throwIfDiscarded(signal);
        events.push("consistency:advance");
      } finally {
        leave();
      }
    });
    const consistencyResult = expect(consistency).rejects.toBeInstanceOf(PathDiscardedError);
    // 아직 시작하지 않은 경로.
    const queued = paths.runExclusive(async () => {
      events.push("queued:run");
    });
    const queuedResult = expect(queued).rejects.toBeInstanceOf(PathDiscardedError);

    await started.promise;
    paths.onLog("x");
    expect(paths.pending.toArray()).toEqual(["x"]);

    // 끊김: 재연결 경로를 넣는다.
    const reconnect = paths.restart(async () => {
      enter();
      events.push("reconnect:run");
      leave();
    });
    // 쌓아 둔 알림은 버린다.
    expect(paths.pending.toArray()).toEqual([]);
    // 재연결 경로가 도는 동안 온 알림은 쌓인다.
    paths.onLog("y");
    release.resolve();

    await consistencyResult;
    await queuedResult;
    await reconnect;
    await settle(paths);

    expect(maxRunning).toBe(1);
    expect(events).toEqual(["consistency:start", "reconnect:run", "log:y"]);
  });

  test("버린 경로가 끝나도 재연결 경로가 끝나기 전에는 대기 큐를 비우지 않는다", async () => {
    const { paths, events } = createHarness();
    const started = Promise.withResolvers<void>();
    const reconnectGate = Promise.withResolvers<void>();
    const first = paths.runExclusive(async (signal) => {
      started.resolve();
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new PathDiscardedError()));
      });
    });
    const firstResult = expect(first).rejects.toBeInstanceOf(PathDiscardedError);
    await started.promise;
    const reconnect = paths.restart(async () => {
      events.push("reconnect:start");
      await reconnectGate.promise;
      events.push("reconnect:end");
    });
    await firstResult;
    paths.onLog("z");
    // 버린 경로가 끝났어도 아직 쌓아 둔다.
    expect(paths.suspended).toBe(true);
    expect(paths.pending.toArray()).toEqual(["z"]);
    reconnectGate.resolve();
    await reconnect;
    await settle(paths);
    expect(events).toEqual(["reconnect:start", "reconnect:end", "log:z"]);
  });

  test("반영 실패는 실패 처리로 넘기고, 그 처리에서 재시작하면 뒤에 쌓인 알림은 버린다", async () => {
    const harness = createHarness();
    const { paths, events, errors } = harness;
    harness.failOn = "b";
    const restarts: string[] = [];
    // 실패 처리에서 재연결을 넣는 main.ts의 동작을 흉내 낸다.
    harness.onErrorHook = () => {
      void paths.restart(async () => {
        restarts.push("reconnect");
      });
    };
    const gate = Promise.withResolvers<void>();
    const exclusive = paths.runExclusive(async () => {
      await gate.promise;
    });
    paths.onLog("a");
    paths.onLog("b");
    paths.onLog("c");
    gate.resolve();
    await exclusive;
    await settle(paths);
    expect(errors).toHaveLength(1);
    expect(restarts).toEqual(["reconnect"]);
    expect(events).toEqual(["log:a"]);
  });

  test("처리를 멈춘 동안(잠금 끊김) 온 알림은 쌓아 두고, 진행 중 경로는 버린다", async () => {
    const harness = createHarness();
    const { paths } = harness;
    const started = Promise.withResolvers<void>();
    const running = paths.runExclusive(async (signal) => {
      started.resolve();
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new PathDiscardedError()));
      });
    });
    const runningResult = expect(running).rejects.toBeInstanceOf(PathDiscardedError);
    await started.promise;
    harness.halted = true;
    paths.discardRunning();
    await runningResult;
    paths.onLog("a");
    expect(paths.pending.toArray()).toEqual(["a"]);
    expect(harness.events).toEqual([]);
  });
});
