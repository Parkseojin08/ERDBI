// 체인 맞추기(지갑 설계 4절). 지갑의 체인이 31337이 아니면 wallet_switchEthereumChain을 요청하고,
// 그 요청이 네트워크 없음(4902)으로 실패했을 때만 wallet_addEthereumChain으로 추가한다.
// 이 순서와 4902 한정은 wagmi injected 커넥터의 switchChain이 처리한다(웹 앱 설계 4.1·7절).
// 추가 값(chainId 0x7a69, RPC http://127.0.0.1:8545, ETH 18자리)은 viem의 hardhat 체인 정의에서 온다.

import type { Config } from "wagmi";
import { switchChain } from "wagmi/actions";
import { REQUIRED_CHAIN_ID } from "./config.ts";
import { runWalletRequest, type WalletResult } from "./errors.ts";

/** 지갑이 보고 있는 체인이 서명에 필요한 체인(31337)인지. */
export function isRequiredChain(chainId: number | undefined): boolean {
  return chainId === REQUIRED_CHAIN_ID;
}

/** 지갑의 체인을 31337로 전환한다. 지갑에 그 체인이 없으면 추가한 뒤 전환된다. */
export function switchToRequiredChain(config: Config): Promise<WalletResult> {
  return runWalletRequest(() => switchChain(config, { chainId: REQUIRED_CHAIN_ID }));
}
