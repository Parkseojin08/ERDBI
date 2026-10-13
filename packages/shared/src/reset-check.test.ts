// 체인 초기화 감지 조건을 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import { detectChainReset, type StoredChainState } from "./reset-check.ts";

const ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const HASH_A = `0x${"aa".repeat(32)}`;
const HASH_B = `0x${"bb".repeat(32)}`;

function stored(overrides: Partial<StoredChainState> = {}): StoredChainState {
  return {
    chainId: 31337,
    contractAddress: ADDRESS,
    checkedBlockNumber: 10,
    checkedBlockHash: HASH_A,
    lastAppliedBlockNumber: 10,
    lastAppliedBlockHash: HASH_A,
    ...overrides,
  };
}

function lookup(hashes: Record<number, string | null>) {
  return async (blockNumber: number): Promise<string | null> =>
    hashes[blockNumber] ?? null;
}

describe("detectChainReset", () => {
  test("저장과 노드가 같으면 초기화가 아니다", async () => {
    expect(
      await detectChainReset(
        stored(),
        { chainId: 31337, contractAddress: ADDRESS },
        lookup({ 10: HASH_A }),
      ),
    ).toBeNull();
  });

  test("체인 ID가 다르면 초기화다", async () => {
    expect(
      await detectChainReset(
        stored(),
        { chainId: 1, contractAddress: ADDRESS },
        lookup({ 10: HASH_A }),
      ),
    ).not.toBeNull();
  });

  test("컨트랙트 주소가 다르면 초기화다(대소문자 무시)", async () => {
    expect(
      await detectChainReset(
        stored(),
        { chainId: 31337, contractAddress: ADDRESS.toUpperCase() },
        lookup({ 10: HASH_A }),
      ),
    ).toBeNull();
    expect(
      await detectChainReset(
        stored(),
        { chainId: 31337, contractAddress: `0x${"cc".repeat(20)}` },
        lookup({ 10: HASH_A }),
      ),
    ).not.toBeNull();
  });

  test("확인 완료 블록 해시가 다르면 초기화다", async () => {
    expect(
      await detectChainReset(
        stored(),
        { chainId: 31337, contractAddress: ADDRESS },
        lookup({ 10: HASH_B }),
      ),
    ).not.toBeNull();
  });

  test("저장한 블록이 노드에 없으면 초기화다", async () => {
    expect(
      await detectChainReset(
        stored(),
        { chainId: 31337, contractAddress: ADDRESS },
        lookup({}),
      ),
    ).not.toBeNull();
  });

  test("마지막 반영 블록만 달라도 초기화다", async () => {
    expect(
      await detectChainReset(
        stored({ lastAppliedBlockNumber: 9, lastAppliedBlockHash: HASH_A }),
        { chainId: 31337, contractAddress: ADDRESS },
        lookup({ 9: HASH_B, 10: HASH_A }),
      ),
    ).not.toBeNull();
  });

  test("블록이 비어 있으면(첫 실행) 비교하지 않는다", async () => {
    expect(
      await detectChainReset(
        stored({
          checkedBlockNumber: null,
          checkedBlockHash: null,
          lastAppliedBlockNumber: null,
          lastAppliedBlockHash: null,
        }),
        { chainId: 31337, contractAddress: ADDRESS },
        lookup({}),
      ),
    ).toBeNull();
  });
});
