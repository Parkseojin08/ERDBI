// 시험 전용 가짜 지갑(EIP-1193 공급자). 서비스 코드에서 가져다 쓰지 않는다.
// MetaMask가 하는 일 중 웹이 쓰는 것만 흉내 낸다: 계정 요청, 체인 전환·추가(4902), personal_sign,
// 트랜잭션 전송(eth_sendTransaction, 가스 추정 실패의 revert 데이터 포함),
// accountsChanged·chainChanged·disconnect 이벤트, 사용자 거부(4001).
// 서명은 Hardhat 기본 계정(공개된 시험용 니모닉)으로 메시지에만 한다.

import { type Hex, hexToString, isHex, numberToHex } from "viem";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { vi } from "vitest";
import { type Config, injected } from "wagmi";
import { createWalletConfig } from "../wallet/config.ts";

const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

/** Hardhat 기본 계정. 1번은 관리자, 3번부터 대여자다. */
export function hardhatAccount(index: number): HDAccount {
  return mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index });
}

type Listener = (payload: never) => void;

interface RequestArguments {
  method: string;
  params?: unknown;
}

function rpcError(code: number, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function firstParam(params: unknown): unknown {
  return Array.isArray(params) ? params[0] : undefined;
}

function hexParam(params: unknown): Hex {
  const first = firstParam(params);
  if (isHex(first)) return first;
  throw rpcError(-32602, "16진수 값이 없다");
}

function chainIdParam(params: unknown): number {
  const first = firstParam(params);
  if (typeof first === "object" && first !== null && "chainId" in first) {
    return Number(first.chainId);
  }
  throw rpcError(-32602, "chainId가 없다");
}

export interface FakeWalletOptions {
  accounts: HDAccount[];
  /** 지갑이 지금 보고 있는 체인. */
  chainId: number;
  /** 지갑에 등록된 체인. 없는 체인으로 전환하면 4902로 실패한다. */
  knownChainIds?: number[];
}

export function createFakeWallet(options: FakeWalletOptions) {
  let accounts = options.accounts;
  let chainId = options.chainId;
  const knownChainIds = new Set(options.knownChainIds ?? [options.chainId]);
  const listeners = new Map<string, Set<Listener>>();
  const failOnce = new Map<string, number>();
  const calls: RequestArguments[] = [];
  // 다음 eth_sendTransaction의 동작. 성공이면 돌려줄 해시, 실패면 revert 데이터.
  let nextTxHash: Hex = numberToHex(999999999999n, { size: 32 });
  let nextRevertData: Hex | null = null;

  function emit(event: string, payload: unknown): void {
    for (const listener of listeners.get(event) ?? []) {
      Reflect.apply(listener, undefined, [payload]);
    }
  }

  function switchTo(next: number): void {
    chainId = next;
    emit("chainChanged", numberToHex(next));
  }

  async function handle({ method, params }: RequestArguments): Promise<unknown> {
    const failure = failOnce.get(method);
    if (failure !== undefined) {
      failOnce.delete(method);
      throw rpcError(failure, failure === 4001 ? "User rejected the request." : "Request failed.");
    }
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return accounts.map((account) => account.address);
      case "wallet_requestPermissions":
        // MetaMask는 이 요청에서 계정 선택 창을 띄운다. wagmi가 연결할 때 먼저 부른다.
        return [
          {
            parentCapability: "eth_accounts",
            caveats: [{ type: "restrictReturnedAccounts", value: accounts.map((a) => a.address) }],
          },
        ];
      case "eth_chainId":
        return numberToHex(chainId);
      case "wallet_switchEthereumChain": {
        const target = chainIdParam(params);
        if (!knownChainIds.has(target)) throw rpcError(4902, "Unrecognized chain ID.");
        switchTo(target);
        return null;
      }
      case "wallet_addEthereumChain": {
        // MetaMask는 체인을 추가한 뒤 그 체인으로 전환한다.
        const target = chainIdParam(params);
        knownChainIds.add(target);
        switchTo(target);
        return null;
      }
      case "personal_sign": {
        const address: unknown = Array.isArray(params) ? params[1] : undefined;
        const signer = accounts.find(
          (account) => account.address.toLowerCase() === String(address).toLowerCase(),
        );
        if (!signer) throw rpcError(4100, "The requested account has not been authorized.");
        return signer.signMessage({ message: { raw: hexParam(params) } });
      }
      // wagmi 쓰기 요청이 전송 전에 부르는 읽기들. 값은 고정이다.
      case "eth_estimateGas":
        return numberToHex(30000);
      case "eth_gasPrice":
      case "eth_maxPriorityFeePerGas":
        return numberToHex(1_000_000_000);
      case "eth_getTransactionCount":
        return numberToHex(0);
      case "eth_sendTransaction": {
        // 가스 추정 실패 때는 revert 데이터를 담아 던진다(채굴되지 않아 해시 없음).
        if (nextRevertData !== null) {
          const data = nextRevertData;
          nextRevertData = null;
          throw Object.assign(new Error("gas estimation failed"), { cause: { data } });
        }
        return nextTxHash;
      }
      default:
        throw rpcError(4200, `가짜 지갑이 지원하지 않는 메서드: ${method}`);
    }
  }

  const provider = {
    request(args: RequestArguments): Promise<unknown> {
      calls.push(args);
      return handle(args);
    },
    on(event: string, listener: Listener): void {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    removeListener(event: string, listener: Listener): void {
      listeners.get(event)?.delete(listener);
    },
  };

  return {
    provider,
    /** 지갑이 받은 요청 기록. */
    calls,
    methods: () => calls.map((call) => call.method),
    callsOf: (method: string) => calls.filter((call) => call.method === method),
    /** 다음 번 이 메서드 요청을 사용자가 거부한 것(4001)으로 만든다. */
    rejectNext(method: string): void {
      failOnce.set(method, 4001);
    },
    /** 다음 번 eth_sendTransaction을 revert 데이터와 함께 실패시킨다. */
    revertNext(data: Hex): void {
      nextRevertData = data;
    },
    /** 다음 성공 전송이 돌려줄 해시. */
    sendHash(hash: Hex): void {
      nextTxHash = hash;
    },
    /** 다음 번 이 메서드 요청을 주어진 오류 코드로 실패시킨다. */
    failNext(method: string, code: number): void {
      failOnce.set(method, code);
    },
    /** 사용자가 지갑에서 계정을 바꿨다. */
    changeAccounts(next: HDAccount[]): void {
      accounts = next;
      emit(
        "accountsChanged",
        next.map((account) => account.address),
      );
    },
    /** 사용자가 지갑에서 체인을 바꿨다. */
    changeChain(next: number): void {
      knownChainIds.add(next);
      switchTo(next);
    },
    /** 지갑이 체인과 연결이 끊겼다(EIP-1193 disconnect). */
    disconnect(): void {
      emit("disconnect", rpcError(4900, "The provider is disconnected from all chains."));
    },
    /** personal_sign에 온 메시지 원문들. */
    signedMessages: () =>
      calls
        .filter((call) => call.method === "personal_sign")
        .map((call) => hexToString(hexParam(call.params))),
  };
}

export type FakeWallet = ReturnType<typeof createFakeWallet>;

/**
 * 가짜 지갑을 injected 커넥터로 붙인 wagmi 설정을 만든다.
 * injected 커넥터는 window가 있어야 공급자를 찾으므로 빈 window를 둔다.
 */
export function createFakeWalletConfig(wallet: FakeWallet): Config {
  vi.stubGlobal("window", {});
  return createWalletConfig({
    multiInjectedProviderDiscovery: false,
    connectors: [
      injected({
        target: () => ({
          id: "fake-wallet",
          name: "Fake Wallet",
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 공급자는 EIP-1193 중 쓰는 부분만 구현한다
          provider: wallet.provider as never,
        }),
      }),
    ],
  });
}
