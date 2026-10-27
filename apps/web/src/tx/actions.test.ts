// 전환 요청의 시험. 가짜 지갑으로 서명 전송·거부·revert를 흉내 낸다.
// 실제 MetaMask 확인과 구분한다(사람 확인 H1·H2).
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { type Abi, encodeErrorResult, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { connect } from "wagmi/actions";
import {
  createFakeWallet,
  createFakeWalletConfig,
  hardhatAccount,
} from "../testing/fake-wallet.ts";
import { signBlockMessages } from "../wallet/sign-guard.ts";
import { requestIssue, requestReceive, requestReturn } from "./actions.ts";
import { revertUnitMessages, SIGN_REJECTED_MESSAGE, TX_FAILED_MESSAGE } from "./revert.ts";
import { loadTxHashes } from "./storage.ts";

const CONTRACT = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const RENTER: Hex = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const TX_HASH: Hex = "0xa1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const ABI: Abi = erbdiBadgeAbi;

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

async function connectedConfig() {
  const wallet = createFakeWallet({ accounts: [hardhatAccount(1)], chainId: 31337 });
  const config = createFakeWalletConfig(wallet);
  const connector = config.connectors[0];
  if (!connector) throw new Error("커넥터가 없다");
  await connect(config, { connector });
  return { config, wallet };
}

describe("전환 요청", () => {
  beforeEach(() => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    vi.stubEnv("VITE_CONTRACT_ADDRESS", CONTRACT);
    // 웹이 노드 HTTP로 직접 요청을 보내면 실패한다. 가스 추정은 지갑이 한다.
    vi.stubGlobal("fetch", () => {
      throw new Error("웹이 노드에 직접 요청했다");
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("발급 요청이 성공하면 소문자 해시를 보관한다", async () => {
    const { config, wallet } = await connectedConfig();
    wallet.sendHash(TX_HASH);

    const result = await requestIssue(config, { requestId: "7", equipmentId: "3", renter: RENTER });

    expect(result).toEqual({ kind: "sent", hash: TX_HASH.toLowerCase() });
    expect(loadTxHashes()).toEqual([TX_HASH.toLowerCase()]);
    const sent = wallet.callsOf("eth_sendTransaction");
    expect(sent).toHaveLength(1);
    // issueBadge 호출이 컨트랙트 주소로 나간다.
    expect(JSON.stringify(sent[0])).toContain(CONTRACT.slice(2).toLowerCase());
  });

  test("가스 추정 실패는 규칙 단위 문구로 보인다. 해시를 보관하지 않는다", async () => {
    const { config, wallet } = await connectedConfig();
    wallet.revertNext(
      encodeErrorResult({
        abi: ABI,
        errorName: "EquipmentHasActiveBadge",
        args: [3n, 9n],
      }),
    );

    const result = await requestIssue(config, { requestId: "7", equipmentId: "3", renter: RENTER });

    expect(result).toEqual({ kind: "failed", message: revertUnitMessages.duplicate });
    expect(loadTxHashes()).toEqual([]);
  });

  test("단위 밖 에러는 트랜잭션 실패만 보인다", async () => {
    const { config, wallet } = await connectedConfig();
    wallet.revertNext(encodeErrorResult({ abi: ABI, errorName: "NotRenter", args: [RENTER, 9n] }));

    const result = await requestReceive(config, "9");

    expect(result).toEqual({ kind: "failed", message: TX_FAILED_MESSAGE });
    expect(loadTxHashes()).toEqual([]);
  });

  test("지갑 거부는 서명 거부로 보인다. 해시를 보관하지 않는다", async () => {
    const { config, wallet } = await connectedConfig();
    wallet.rejectNext("eth_sendTransaction");

    const result = await requestReceive(config, "9");

    expect(result).toEqual({ kind: "rejected", message: SIGN_REJECTED_MESSAGE });
    expect(loadTxHashes()).toEqual([]);
  });

  test("개발 모드에서 실패하면 콘솔에 동작과 인자를 남기고 화면 문구는 그대로다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { config, wallet } = await connectedConfig();
      wallet.revertNext(
        encodeErrorResult({ abi: ABI, errorName: "NotRenter", args: [RENTER, 9n] }),
      );

      const result = await requestIssue(config, {
        requestId: "7",
        equipmentId: "3",
        renter: RENTER,
      });

      expect(result).toEqual({ kind: "failed", message: TX_FAILED_MESSAGE });
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [label, detail] = errorSpy.mock.calls[0] ?? [];
      expect(String(label)).toContain("[erbdi-tx] issue");
      expect(detail).toMatchObject({
        context: { requestId: "7", equipmentId: "3", renter: RENTER },
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  test("지갑 거부는 콘솔에 남기지 않는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { config, wallet } = await connectedConfig();
      wallet.rejectNext("eth_sendTransaction");

      await requestReceive(config, "9");

      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
  test("지갑이 끊겼으면 서명을 요청하지 않고 안내한다", async () => {
    const wallet = createFakeWallet({ accounts: [hardhatAccount(1)], chainId: 31337 });
    const config = createFakeWalletConfig(wallet);

    const result = await requestReturn(config, "5");

    expect(result).toEqual({ kind: "blocked", message: signBlockMessages.disconnected });
    expect(wallet.callsOf("eth_sendTransaction")).toHaveLength(0);
    expect(loadTxHashes()).toEqual([]);
  });

  test("체인이 다르면 서명을 요청하지 않고 안내한다", async () => {
    const wallet = createFakeWallet({
      accounts: [hardhatAccount(3)],
      chainId: 1,
      knownChainIds: [1, 31337],
    });
    const config = createFakeWalletConfig(wallet);
    const connector = config.connectors[0];
    if (!connector) throw new Error("커넥터가 없다");
    await connect(config, { connector });

    const result = await requestReceive(config, "5");

    expect(result).toEqual({ kind: "blocked", message: signBlockMessages["wrong-chain"] });
    expect(wallet.callsOf("eth_sendTransaction")).toHaveLength(0);
    expect(loadTxHashes()).toEqual([]);
  });
});
