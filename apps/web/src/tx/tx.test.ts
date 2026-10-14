import { afterEach, describe, expect, test, vi } from "vitest";
import { contractAddress, txStatusIntervalMs } from "./config.ts";
import { addTxHash, clearTxHashes, loadTxHashes, removeTxHash, txStorage } from "./storage.ts";

const HASH = `0x${"a1".repeat(32)}`;

function fakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
  };
}

describe("tx storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("sessionStorage가 없으면 빈 목록이다", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(loadTxHashes()).toEqual([]);
  });

  test("해시만 보관하고 형식 오류는 버린다", () => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    addTxHash(HASH);
    addTxHash(HASH);
    addTxHash("0x123");
    addTxHash("대문자");
    expect(loadTxHashes()).toEqual([HASH]);
  });

  test("지우고 모두 지운다", () => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    addTxHash(HASH);
    removeTxHash(HASH);
    expect(loadTxHashes()).toEqual([]);
    addTxHash(HASH);
    clearTxHashes();
    expect(loadTxHashes()).toEqual([]);
  });
});

describe("tx storage snapshot", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // useSyncExternalStore는 getSnapshot이 같은 저장 상태에서 같은 참조를 돌려줘야 한다.
  // 매번 새 배열을 만들면 React가 무한 갱신(Maximum update depth exceeded)을 낸다.
  test("저장 상태가 같으면 같은 참조를 돌려준다", () => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    addTxHash(HASH);
    const first = txStorage.getSnapshot();
    expect(txStorage.getSnapshot()).toBe(first);
    expect(txStorage.getSnapshot()).toBe(first);
    expect(first).toEqual([HASH]);
  });

  test("저장 상태가 바뀌면 새 참조를 돌려주고 알린다", () => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    const listener = vi.fn();
    const unsubscribe = txStorage.subscribe(listener);
    const before = txStorage.getSnapshot();
    addTxHash(HASH);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(txStorage.getSnapshot()).not.toBe(before);
    expect(txStorage.getSnapshot()).toEqual([HASH]);
    unsubscribe();
  });
});

describe("tx config", () => {
  test("상태 확인 간격. 기본 1초다", () => {
    expect(txStatusIntervalMs({})).toBe(1000);
    expect(txStatusIntervalMs({ VITE_TX_STATUS_INTERVAL: "2s" })).toBe(2000);
    expect(txStatusIntervalMs({ VITE_TX_STATUS_INTERVAL: "500ms" })).toBe(500);
    expect(txStatusIntervalMs({ VITE_TX_STATUS_INTERVAL: "x" })).toBe(1000);
  });

  test("컨트랙트 주소. 소문자 0x 42자가 아니면 던진다", () => {
    expect(
      contractAddress({
        VITE_CONTRACT_ADDRESS: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
      }),
    ).toBe("0x5fbdb2315678afecb367f032d93f642f64180aa3");
    expect(() => contractAddress({})).toThrow("VITE_CONTRACT_ADDRESS");
    expect(() => contractAddress({ VITE_CONTRACT_ADDRESS: "0x123" })).toThrow(
      "VITE_CONTRACT_ADDRESS",
    );
  });
});
