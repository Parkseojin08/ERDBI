// 수집기 실행 조립(4.2 시작, 4.5 정합성 타이머, 4.6 잠금 끊김·재획득, 4.7 재연결)을 확인한다.
// DB·노드 없이 돈다. 잠금 전용 연결·구독·절차·시간은 가짜로 넣고 호출 순서를 본다.
import { describe, expect, test } from "vitest";
import type { RestoreOutcome } from "./apply/restore-state.ts";
import type { ChainLog } from "./chain/client.ts";
import type { LogSubscription, SubscribeCallbacks } from "./chain/subscribe.ts";
import type { ManualOptions } from "./cli.ts";
import type { DbClient } from "./db/pool.ts";
import { RunTokenMismatchError } from "./db/sync-state.ts";
import type { LockConnection } from "./lock/lock.ts";
import { type PendingQueue, throwIfDiscarded } from "./pipeline/queue.ts";
import { CollectorRuntime, type CollectorSteps } from "./runtime.ts";
import type { ConsistencyOutcome } from "./sync/consistency.ts";
import type { RecoverOutcome } from "./sync/recovery.ts";
import type { BeginRun } from "./sync/startup.ts";

const RECONNECT_MS = 1_000;
const CONSISTENCY_MS = 60_000;
const NO_MANUAL: ManualOptions = { restoreBadgeId: null, rescanFrom: null, rescanTo: null };
const RECOVERED: RecoverOutcome = {
  fromBlock: 0,
  toBlock: 3,
  applied: 0,
  skipped: 0,
  restored: [],
};
const CLEAN: ConsistencyOutcome = {
  reset: false,
  resetReason: null,
  foundEvents: 0,
  restoredBadges: [],
  reconnectNeeded: false,
};
const NO_RESET = { reset: false, reason: null } as const;

/** 잠금 연결마다 다른 가짜 쿼리 연결. 절차가 가짜라 쿼리는 하지 않는다. */
function fakeDb(): DbClient {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
  return {} as unknown as DbClient;
}

/** 시험용 구독 알림. 블록 번호로 구분한다. */
function logAt(blockNumber: number): ChainLog {
  return {
    address: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
    blockHash: `0x${"a".repeat(64)}`,
    blockNumber,
    transactionHash: `0x${blockNumber.toString(16).padStart(64, "0")}`,
    logIndex: 0,
    topics: [],
    data: "0x",
    removed: false,
    blockTimestamp: null,
  };
}

class FakeLock implements LockConnection {
  readonly db = fakeDb();
  readonly id: number;
  failConnect: Error | null = null;
  ended = false;
  private readonly events: string[];
  private readonly listeners: Array<() => void> = [];

  constructor(id: number, events: string[]) {
    this.id = id;
    this.events = events;
  }

  async connect(): Promise<void> {
    this.events.push(`lock#${this.id}:connect`);
    if (this.failConnect !== null) {
      throw this.failConnect;
    }
  }

  async end(): Promise<void> {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.events.push(`lock#${this.id}:end`);
    // pg.Client는 닫힌 뒤 end 알림을 낸다.
    queueMicrotask(() => this.emitLost());
  }

  onLost(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** 서버 쪽 끊김(DB 재시작 등): error 뒤 end가 온다. */
  drop(): void {
    this.emitLost();
    this.emitLost();
  }

  private emitLost(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

class FakeSubscription implements LogSubscription {
  readonly id: number;
  stopped = false;
  private readonly callbacks: SubscribeCallbacks;

  constructor(id: number, callbacks: SubscribeCallbacks) {
    this.id = id;
    this.callbacks = callbacks;
  }

  readonly stop = (): void => {
    this.stopped = true;
  };

  emit(log: ChainLog): void {
    if (!this.stopped) {
      this.callbacks.onLog(log);
    }
  }

  /** close·오류 알림. 멈춘 뒤에도 늦게 올 수 있다. */
  disconnect(reason = "WebSocket 연결이 닫혔다"): void {
    this.callbacks.onDisconnect(reason);
  }
}

interface Behavior {
  beginRun: (lockId: number) => Promise<BeginRun>;
  checkAndReset: () => Promise<{ readonly reset: boolean; readonly reason: string | null }>;
  recover: (signal: AbortSignal) => Promise<RecoverOutcome>;
  applyLog: (log: ChainLog) => Promise<void>;
  checkConsistency: (
    pending: PendingQueue<ChainLog>,
    signal: AbortSignal,
  ) => Promise<ConsistencyOutcome>;
  restoreBadge: (badgeId: bigint) => Promise<RestoreOutcome>;
  /** 잠금 재획득 때 새 연결을 만든 직후 부른다(연결 실패를 심는다). */
  onNewLock: (lock: FakeLock) => void;
}

interface FakeTimer {
  readonly ms: number;
  readonly task: () => void;
  cancelled: boolean;
}

interface Harness {
  readonly runtime: CollectorRuntime;
  readonly behavior: Behavior;
  readonly events: string[];
  readonly logs: string[];
  readonly errors: string[];
  readonly exits: number[];
  readonly locks: FakeLock[];
  readonly subscriptions: FakeSubscription[];
  readonly timers: FakeTimer[];
}

function createHarness(): Harness {
  const events: string[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const exits: number[] = [];
  const locks: FakeLock[] = [new FakeLock(0, events)];
  const subscriptions: FakeSubscription[] = [];
  const timers: FakeTimer[] = [];
  let begun = 0;
  const behavior: Behavior = {
    beginRun: async () => {
      begun += 1;
      return { locked: true, runToken: `token-${begun}`, createdRow: false };
    },
    checkAndReset: async () => NO_RESET,
    recover: async () => RECOVERED,
    applyLog: async () => undefined,
    checkConsistency: async () => CLEAN,
    restoreBadge: async () => ({ restored: true }),
    onNewLock: () => undefined,
  };
  const lockIdOf = (db: DbClient): number => locks.findIndex((lock) => lock.db === db);
  const steps: CollectorSteps = {
    beginRun: async (db) => {
      events.push(`beginRun@${lockIdOf(db)}`);
      return behavior.beginRun(lockIdOf(db));
    },
    checkAndReset: async () => {
      events.push("checkAndReset");
      return behavior.checkAndReset();
    },
    subscribe: (callbacks) => {
      const subscription = new FakeSubscription(subscriptions.length, callbacks);
      events.push(`subscribe#${subscription.id}`);
      subscriptions.push(subscription);
      return subscription;
    },
    recover: async (signal) => {
      events.push("recover");
      return behavior.recover(signal);
    },
    applyLog: async (log) => {
      events.push(`apply:${log.blockNumber}`);
      return behavior.applyLog(log);
    },
    checkConsistency: async (pending, signal) => {
      events.push("consistency");
      return behavior.checkConsistency(pending, signal);
    },
    restoreBadge: async (badgeId) => {
      events.push(`restore:${badgeId}`);
      return behavior.restoreBadge(badgeId);
    },
    rescan: async (fromBlock, toBlock) => {
      events.push(`rescan:${fromBlock}-${toBlock}`);
      return { added: 2 };
    },
    unlock: async (db) => {
      events.push(`unlock@${lockIdOf(db)}`);
    },
  };
  const initialLock = locks[0];
  if (initialLock === undefined) {
    throw new Error("첫 잠금 연결이 없다");
  }
  const runtime = new CollectorRuntime(
    {
      reconnectIntervalMs: RECONNECT_MS,
      consistencyCheckIntervalMs: CONSISTENCY_MS,
      createSteps: () => steps,
      createLockConnection: () => {
        const lock = new FakeLock(locks.length, events);
        locks.push(lock);
        behavior.onNewLock(lock);
        return lock;
      },
      closePool: async () => {
        events.push("closePool");
      },
      sleep: async (ms) => {
        events.push(`sleep:${ms}`);
        // 재시도 반복이 다른 작업을 막지 않게 한 번 양보한다.
        await new Promise((resolve) => setImmediate(resolve));
      },
      every: (ms, task) => {
        const timer: FakeTimer = { ms, task, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      exit: (code) => {
        exits.push(code);
      },
      log: (message) => logs.push(message),
      error: (message) => errors.push(message),
    },
    initialLock,
  );
  return { runtime, behavior, events, logs, errors, exits, locks, subscriptions, timers };
}

/** 대기 중인 작업이 모두 돌 때까지 기다린다(가짜 절차는 바로 끝난다). */
async function flush(): Promise<void> {
  for (let round = 0; round < 30; round += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** 시작을 마친 시험대. 시작 단계의 기록은 비운다. */
async function startedHarness(): Promise<Harness> {
  const harness = createHarness();
  await harness.runtime.start(NO_MANUAL);
  await flush();
  harness.events.length = 0;
  return harness;
}

function activeTimers(harness: Harness): FakeTimer[] {
  return harness.timers.filter((timer) => !timer.cancelled);
}

/** 켜져 있는 정합성 타이머를 한 번 울린다. */
function tick(harness: Harness): void {
  const [timer] = activeTimers(harness);
  if (timer === undefined) {
    throw new Error("켜진 정합성 타이머가 없다");
  }
  timer.task();
}

function subscriptionAt(harness: Harness, index: number): FakeSubscription {
  const found = harness.subscriptions[index];
  if (found === undefined) {
    throw new Error(`구독 #${index}이 없다`);
  }
  return found;
}

function lockAt(harness: Harness, index: number): FakeLock {
  const found = harness.locks[index];
  if (found === undefined) {
    throw new Error(`잠금 연결 #${index}이 없다`);
  }
  return found;
}

/** 재연결(4.7)·잠금 재획득 뒤 4.2의 2부터 다시 하는 순서. */
const RESYNC_AFTER_WAIT = [`sleep:${RECONNECT_MS}`, "checkAndReset", "subscribe#1", "recover"];

describe("CollectorRuntime 시작(4.2)", () => {
  test("잠금·토큰 → 초기화 확인 → 구독 → 누락 복구 순서이고, 그동안 온 알림은 복구 뒤 도착 순서대로 반영한다", async () => {
    const harness = createHarness();
    const gate = Promise.withResolvers<void>();
    harness.behavior.recover = async () => {
      subscriptionAt(harness, 0).emit(logAt(5));
      subscriptionAt(harness, 0).emit(logAt(6));
      await gate.promise;
      return RECOVERED;
    };
    const started = harness.runtime.start(NO_MANUAL);
    await flush();
    expect(harness.events).toEqual(["beginRun@0", "checkAndReset", "subscribe#0", "recover"]);
    expect(harness.runtime.paths.pending.size).toBe(2);
    expect(harness.timers).toHaveLength(0);

    gate.resolve();
    await started;
    await flush();
    expect(harness.events.slice(4)).toEqual(["apply:5", "apply:6"]);
    expect(harness.runtime.currentRunToken).toBe("token-1");
    expect(activeTimers(harness).map((timer) => timer.ms)).toEqual([CONSISTENCY_MS]);
    expect(harness.logs).toContain("평상시 반영 중");
  });

  test("다른 수집기가 잠금을 잡고 있으면 종료하고 구독·타이머를 시작하지 않는다", async () => {
    const harness = createHarness();
    harness.behavior.beginRun = async () => ({ locked: false });
    await harness.runtime.start(NO_MANUAL);
    expect(harness.exits).toEqual([1]);
    expect(harness.events).toEqual(["beginRun@0"]);
    expect(harness.subscriptions).toHaveLength(0);
    expect(harness.timers).toHaveLength(0);
  });

  test("수동 절차는 누락 복구 뒤, 평상시 전에 상태 복구 → 이력 재수집 순서로 한다", async () => {
    const harness = createHarness();
    await harness.runtime.start({ restoreBadgeId: 7n, rescanFrom: 0, rescanTo: 11 });
    expect(harness.events).toEqual([
      "beginRun@0",
      "checkAndReset",
      "subscribe#0",
      "recover",
      "restore:7",
      "rescan:0-11",
    ]);
    expect(harness.logs).toContain("상태 복구 완료: 7번 배지");
    expect(harness.logs).toContain("이력 재수집: 0번부터 11번까지 2건 추가");
    expect(activeTimers(harness)).toHaveLength(1);
  });

  test("수동 상태 복구의 노드 요청이 실패하면 배지 없음으로 넘기지 않고 시작 실패로 끝난다", async () => {
    const harness = createHarness();
    harness.behavior.restoreBadge = async () => {
      throw new Error("The request took too long to respond.");
    };
    await expect(
      harness.runtime.start({ restoreBadgeId: 7n, rescanFrom: null, rescanTo: null }),
    ).rejects.toThrow("too long");
    expect(harness.logs.some((line) => line.startsWith("상태 복구 불가"))).toBe(false);
    expect(harness.timers).toHaveLength(0);
  });

  test("시작 중 끊기면 시작 경로를 버리고 재연결 경로가 이어가며, 수동 절차는 하지 않았다고 알린다", async () => {
    const harness = createHarness();
    const gate = Promise.withResolvers<void>();
    let recoverCalls = 0;
    harness.behavior.recover = async (signal) => {
      recoverCalls += 1;
      if (recoverCalls === 1) {
        await gate.promise;
        throwIfDiscarded(signal);
      }
      return RECOVERED;
    };
    const started = harness.runtime.start({ restoreBadgeId: 7n, rescanFrom: null, rescanTo: null });
    await flush();
    subscriptionAt(harness, 0).disconnect();
    gate.resolve();
    await started;
    await flush();
    expect(harness.events).toEqual([
      "beginRun@0",
      "checkAndReset",
      "subscribe#0",
      "recover",
      ...RESYNC_AFTER_WAIT,
    ]);
    expect(harness.errors).toContain("시작 절차를 끊김으로 중단했다. 재연결 경로가 이어간다.");
    expect(
      harness.errors.some((line) => line.startsWith("수동 절차(--restore-badge·--rescan)")),
    ).toBe(true);
    expect(activeTimers(harness)).toHaveLength(1);
  });
});

describe("CollectorRuntime 재연결(4.7)", () => {
  test("구독이 끊기면 재연결 간격 뒤 초기화 확인 → 재구독 → 누락 복구를 다시 하고, 이전 구독의 늦은 끊김은 무시한다", async () => {
    const harness = await startedHarness();
    subscriptionAt(harness, 0).disconnect();
    await flush();
    expect(subscriptionAt(harness, 0).stopped).toBe(true);
    expect(harness.events).toEqual(RESYNC_AFTER_WAIT);
    expect(harness.errors).toContain("노드 연결 끊김, 재연결한다: WebSocket 연결이 닫혔다");

    subscriptionAt(harness, 0).disconnect("WebSocket 오류로 연결이 끊겼다");
    await flush();
    expect(harness.events).toEqual(RESYNC_AFTER_WAIT);
  });

  test("끊기면 쌓아 둔 알림과 진행 중이던 경로를 버리고, 그 경로가 멈춘 뒤에 재연결한다", async () => {
    const harness = await startedHarness();
    const gate = Promise.withResolvers<void>();
    const seen: { signal: AbortSignal | null } = { signal: null };
    harness.behavior.checkConsistency = async (_pending, signal) => {
      seen.signal = signal;
      await gate.promise;
      throwIfDiscarded(signal);
      return CLEAN;
    };
    tick(harness);
    await flush();
    subscriptionAt(harness, 0).emit(logAt(7));
    expect(harness.runtime.paths.pending.size).toBe(1);

    subscriptionAt(harness, 0).disconnect();
    await flush();
    expect(seen.signal?.aborted).toBe(true);
    expect(harness.runtime.paths.pending.size).toBe(0);
    // 버린 정합성 확인이 아직 끝나지 않아 재연결은 시작하지 않았다.
    expect(harness.events).toEqual(["consistency"]);

    gate.resolve();
    await flush();
    // 버린 알림(7번 블록)은 반영하지 않는다. 누락 복구가 다시 읽는다.
    expect(harness.events).toEqual(["consistency", ...RESYNC_AFTER_WAIT]);
  });

  test("재연결 중 노드 요청이 실패하면 간격을 두고 다시 시도한다", async () => {
    const harness = await startedHarness();
    let calls = 0;
    harness.behavior.checkAndReset = async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error("HTTP request failed.");
      }
      return NO_RESET;
    };
    subscriptionAt(harness, 0).disconnect();
    await flush();
    expect(harness.events).toEqual([
      `sleep:${RECONNECT_MS}`,
      "checkAndReset",
      `sleep:${RECONNECT_MS}`,
      "checkAndReset",
      "subscribe#1",
      "recover",
    ]);
    expect(
      harness.errors.some((line) =>
        line.startsWith("재연결 실패, 다시 시도한다: HTTP request failed."),
      ),
    ).toBe(true);
  });

  test("구독 반영이 실패하면(노드 요청 시간 초과 등) 재연결한다", async () => {
    const harness = await startedHarness();
    harness.behavior.applyLog = async () => {
      throw new Error("The request took too long to respond.");
    };
    subscriptionAt(harness, 0).emit(logAt(8));
    await flush();
    expect(harness.events).toEqual(["apply:8", ...RESYNC_AFTER_WAIT]);
    expect(harness.errors).toContain(
      "처리 실패, 재연결한다: The request took too long to respond.",
    );
  });
});

describe("CollectorRuntime 정합성 타이머(4.5)", () => {
  test("간격마다 배타 경로로 돌고, 앞 확인이 끝나기 전의 틱은 겹쳐 넣지 않으며, 그동안 온 알림은 끝난 뒤 반영한다", async () => {
    const harness = await startedHarness();
    const gate = Promise.withResolvers<void>();
    harness.behavior.checkConsistency = async () => {
      await gate.promise;
      return CLEAN;
    };
    tick(harness);
    tick(harness);
    await flush();
    subscriptionAt(harness, 0).emit(logAt(9));
    expect(harness.events).toEqual(["consistency"]);

    gate.resolve();
    await flush();
    expect(harness.events).toEqual(["consistency", "apply:9"]);

    tick(harness);
    await flush();
    expect(harness.events).toEqual(["consistency", "apply:9", "consistency"]);
  });

  test("누락을 찾으면 확인을 끝낸 뒤 재연결한다", async () => {
    const harness = await startedHarness();
    harness.behavior.checkConsistency = async () => ({
      ...CLEAN,
      foundEvents: 2,
      restoredBadges: [3n],
      reconnectNeeded: true,
    });
    tick(harness);
    await flush();
    expect(harness.events).toEqual(["consistency", ...RESYNC_AFTER_WAIT]);
    expect(harness.logs).toContain("상태 복구: 3번 배지");
    expect(harness.logs).toContain("누락 2건을 찾아 재연결한다");
  });

  test("확인 중 노드 요청이 실패하면(배지 조회 시간 초과 등) 재연결한다", async () => {
    const harness = await startedHarness();
    harness.behavior.checkConsistency = async () => {
      throw new Error("The request took too long to respond.");
    };
    tick(harness);
    await flush();
    expect(harness.events).toEqual(["consistency", ...RESYNC_AFTER_WAIT]);
  });
});

describe("CollectorRuntime 잠금 끊김·재획득(4.6)", () => {
  test("잠금 연결이 끊기면 멈추고, 간격 뒤 새 연결로 잠금·새 토큰을 얻어 대기 없이 4.2의 2부터 다시 한다", async () => {
    const harness = await startedHarness();
    lockAt(harness, 0).drop();
    await flush();
    expect(subscriptionAt(harness, 0).stopped).toBe(true);
    expect(harness.events).toEqual([
      "lock#0:end",
      `sleep:${RECONNECT_MS}`,
      "lock#1:connect",
      "beginRun@1",
      "checkAndReset",
      "subscribe#1",
      "recover",
    ]);
    // error·end가 둘 다 와도 한 번만 처리한다.
    expect(harness.errors.filter((line) => line.startsWith("잠금 연결이 끊겼다"))).toHaveLength(1);
    expect(harness.runtime.currentRunToken).toBe("token-2");
    expect(harness.timers[0]?.cancelled).toBe(true);
    expect(activeTimers(harness)).toHaveLength(1);

    // 버린 연결(#0)의 늦은 알림으로 다시 멈추지 않는다.
    const before = [...harness.events];
    lockAt(harness, 0).drop();
    await flush();
    expect(harness.events).toEqual(before);
  });

  test("잠금을 잃은 동안 온 알림은 반영하지 않고, 재획득 뒤 누락 복구가 다시 읽는다", async () => {
    const harness = await startedHarness();
    const connectGate = Promise.withResolvers<void>();
    harness.behavior.onNewLock = (fresh) => {
      fresh.connect = async () => {
        harness.events.push(`lock#${fresh.id}:connect`);
        await connectGate.promise;
      };
    };
    lockAt(harness, 0).drop();
    await flush();
    // 늦게 온 알림(멈춘 구독 대신 처리 순서에 직접 넣는다).
    harness.runtime.paths.onLog(logAt(10));
    expect(harness.runtime.paths.pending.size).toBe(1);
    connectGate.resolve();
    await flush();
    expect(harness.events).not.toContain("apply:10");
    expect(harness.events.slice(-3)).toEqual(["checkAndReset", "subscribe#1", "recover"]);
    expect(harness.runtime.paths.pending.size).toBe(0);
  });

  test("새 연결 실패·토큰 기록 실패면 그 연결을 닫고 다시 시도한다", async () => {
    const harness = await startedHarness();
    harness.behavior.onNewLock = (fresh) => {
      if (fresh.id === 1) {
        fresh.failConnect = new Error("connect ECONNREFUSED");
      }
    };
    const beginRun = harness.behavior.beginRun;
    harness.behavior.beginRun = async (lockId) => {
      if (lockId === 2) {
        throw new Error("sync_state 쓰기 실패");
      }
      return beginRun(lockId);
    };
    lockAt(harness, 0).drop();
    await flush();
    expect(harness.events).toEqual([
      "lock#0:end",
      `sleep:${RECONNECT_MS}`,
      "lock#1:connect",
      "lock#1:end",
      `sleep:${RECONNECT_MS}`,
      "lock#2:connect",
      "beginRun@2",
      "lock#2:end",
      `sleep:${RECONNECT_MS}`,
      "lock#3:connect",
      "beginRun@3",
      "checkAndReset",
      "subscribe#1",
      "recover",
    ]);
    expect(harness.errors).toContain("잠금 연결 실패, 다시 시도한다: connect ECONNREFUSED");
    expect(harness.errors).toContain("잠금 재시도 실패, 다시 시도한다: sync_state 쓰기 실패");
    // 닫은 연결(#2)의 end 알림으로 다시 끊김 처리를 시작하지 않는다.
    expect(harness.errors.filter((line) => line.startsWith("잠금 연결이 끊겼다"))).toHaveLength(1);
    expect(activeTimers(harness)).toHaveLength(1);
  });

  test("잠금 재시도 때 다른 수집기가 잠금을 잡고 있으면 종료한다", async () => {
    const harness = await startedHarness();
    harness.behavior.beginRun = async () => ({ locked: false });
    lockAt(harness, 0).drop();
    await flush();
    expect(harness.exits).toEqual([1]);
    expect(harness.events).not.toContain("checkAndReset");
    expect(activeTimers(harness)).toHaveLength(0);
  });

  test("실행 토큰이 바뀌어 반영이 막히면 잠금 끊김으로 처리한다", async () => {
    const harness = await startedHarness();
    harness.behavior.applyLog = async () => {
      throw new RunTokenMismatchError("실행 토큰이 바뀌었다");
    };
    subscriptionAt(harness, 0).emit(logAt(11));
    await flush();
    expect(harness.errors).toContain("실행 토큰이 바뀌었다. 잠금 끊김으로 처리한다.");
    expect(harness.events).toEqual([
      "apply:11",
      "lock#0:end",
      `sleep:${RECONNECT_MS}`,
      "lock#1:connect",
      "beginRun@1",
      "checkAndReset",
      "subscribe#1",
      "recover",
    ]);
  });

  test("시작 중 잠금을 잃으면 시작이 타이머를 켜지 않고, 재획득 경로가 켠다", async () => {
    const harness = createHarness();
    const recoverGate = Promise.withResolvers<void>();
    const connectGate = Promise.withResolvers<void>();
    let recoverCalls = 0;
    harness.behavior.recover = async (signal) => {
      recoverCalls += 1;
      if (recoverCalls === 1) {
        await recoverGate.promise;
        throwIfDiscarded(signal);
      }
      return RECOVERED;
    };
    harness.behavior.onNewLock = (fresh) => {
      fresh.connect = async () => {
        harness.events.push(`lock#${fresh.id}:connect`);
        await connectGate.promise;
      };
    };
    const started = harness.runtime.start(NO_MANUAL);
    await flush();
    lockAt(harness, 0).drop();
    recoverGate.resolve();
    await started;
    await flush();
    expect(harness.timers).toHaveLength(0);
    expect(harness.logs).not.toContain("평상시 반영 중");

    connectGate.resolve();
    await flush();
    expect(activeTimers(harness)).toHaveLength(1);
    expect(harness.events.slice(-3)).toEqual(["checkAndReset", "subscribe#1", "recover"]);
  });
});

describe("CollectorRuntime 종료", () => {
  test("타이머·구독을 멈추고 잠금을 놓은 뒤 연결을 닫으며, 그 뒤의 끊김 알림은 무시한다", async () => {
    const harness = await startedHarness();
    await harness.runtime.shutdown();
    expect(harness.events).toEqual(["unlock@0", "closePool", "lock#0:end"]);
    expect(subscriptionAt(harness, 0).stopped).toBe(true);
    expect(activeTimers(harness)).toHaveLength(0);

    subscriptionAt(harness, 0).disconnect();
    lockAt(harness, 0).drop();
    await flush();
    expect(harness.events).toEqual(["unlock@0", "closePool", "lock#0:end"]);
    expect(harness.errors).toEqual([]);
  });
});
