// 서명 요청을 해도 되는 상태인지 판단한다(지갑 설계 4절).
// 지갑 연결이 끊겼거나 체인이 31337이 아니면 서명 요청을 막고 안내한다.

import { isRequiredChain } from "./chain.ts";
import { REQUIRED_CHAIN_ID } from "./config.ts";

export type SignBlockReason = "disconnected" | "wrong-chain";

export interface WalletState {
  status: "connected" | "connecting" | "reconnecting" | "disconnected";
  address?: string | undefined;
  chainId?: number | undefined;
}

/** 서명을 막아야 하는 이유. 서명할 수 있으면 null이다. */
export function signBlockReason(wallet: WalletState): SignBlockReason | null {
  if (wallet.status !== "connected" || !wallet.address) return "disconnected";
  if (!isRequiredChain(wallet.chainId)) return "wrong-chain";
  return null;
}

export type SignButtonState = "ready" | "blocked" | "checking";

/**
 * 발급·수령·반납 버튼 자리의 상태(웹 앱 설계 5절·5.1).
 * ready면 버튼을, blocked면 버튼 대신 안내와 "지갑 다시 연결"(체인 다름이면 전환) 버튼을 보인다.
 * 화면을 막 열어 wagmi가 이전 연결을 복구하는 중(reconnecting)이면 checking으로 두고 둘 다 보이지 않는다.
 */
export function signButtonState(wallet: WalletState): SignButtonState {
  if (wallet.status === "reconnecting") return "checking";
  return signBlockReason(wallet) === null ? "ready" : "blocked";
}

export const signBlockMessages: Record<SignBlockReason, string> = {
  disconnected: "지갑이 연결돼 있지 않아 서명을 요청할 수 없습니다. 지갑을 다시 연결하세요.",
  "wrong-chain": `지갑의 네트워크가 로컬 네트워크(체인 ID ${REQUIRED_CHAIN_ID})가 아니어서 서명을 요청할 수 없습니다. 네트워크를 전환하세요.`,
};
