import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TEST_CONFIG } from "../testing/test-app.ts";
import { NonceStore } from "./nonce.store.ts";

describe("NonceStore", () => {
  let store: NonceStore;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-12T00:00:00.000Z") });
    store = new NonceStore({ ...TEST_CONFIG, nonceTtlMs: 60_000 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("발급한 nonce는 EIP-4361 형식(영숫자 8자 이상)이고 만료 시각이 붙는다", () => {
    const issued = store.issue();
    expect(issued.nonce).toMatch(/^[a-zA-Z0-9]{8,}$/);
    expect(issued.expiresAt).toEqual(new Date("2026-10-12T00:01:00.000Z"));
  });

  test("발급할 때마다 다른 값이다", () => {
    const nonces = new Set(Array.from({ length: 100 }, () => store.issue().nonce));
    expect(nonces.size).toBe(100);
  });

  test("한 번만 쓸 수 있다", () => {
    const { nonce } = store.issue();
    expect(store.consume(nonce)).toBe(true);
    expect(store.consume(nonce)).toBe(false);
  });

  test("발급하지 않은 nonce는 거부한다", () => {
    store.issue();
    expect(store.consume("neverissued123")).toBe(false);
  });

  test("만료 직전까지 쓸 수 있고 만료 시각부터는 거부한다", () => {
    const first = store.issue();
    const second = store.issue();
    vi.advanceTimersByTime(59_999);
    expect(store.consume(first.nonce)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(store.consume(second.nonce)).toBe(false);
  });

  test("만료된 nonce는 한 번 거부된 뒤에도 다시 쓸 수 없다", () => {
    const { nonce } = store.issue();
    vi.advanceTimersByTime(60_000);
    expect(store.consume(nonce)).toBe(false);
    expect(store.consume(nonce)).toBe(false);
  });

  test("발급할 때 만료된 nonce를 치운다", () => {
    store.issue();
    store.issue();
    vi.advanceTimersByTime(30_000);
    const alive = store.issue();
    expect(store.size).toBe(3);
    vi.advanceTimersByTime(30_000);
    store.issue();
    expect(store.size).toBe(2);
    expect(store.consume(alive.nonce)).toBe(true);
  });

  test("상한을 넘으면 가장 먼저 발급한 것부터 버린다", () => {
    const first = store.issue();
    const second = store.issue();
    for (let count = 2; count < 10_000; count += 1) {
      store.issue();
    }
    expect(store.size).toBe(10_000);
    store.issue();
    expect(store.size).toBe(10_000);
    expect(store.consume(first.nonce)).toBe(false);
    expect(store.consume(second.nonce)).toBe(true);
  });
});
