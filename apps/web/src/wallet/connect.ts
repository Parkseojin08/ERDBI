// 지갑 찾기와 연결(지갑 설계 4절·5.2). 지갑은 wagmi injected 커넥터를 거쳐 EIP-1193 request로만 부른다.

import type { Config, Connector } from "wagmi";
import { connect } from "wagmi/actions";
import { runWalletRequest, type WalletResult } from "./errors.ts";

/** wagmi가 window.ethereum에 붙이는 기본 injected 커넥터의 id. */
const GENERIC_INJECTED_ID = "injected";

/**
 * 사용자가 고를 지갑 목록.
 * EIP-6963 알림으로 찾은 지갑이 있으면 그것만 보이고(여러 개면 사용자가 고른다),
 * 없으면 window.ethereum이 있을 때 기본 injected 하나를 보인다. 둘 다 없으면 빈 목록이다.
 */
export function selectableConnectors(
  connectors: readonly Connector[],
  windowEthereumExists: boolean,
): Connector[] {
  const injectedOnly = connectors.filter((connector) => connector.type === "injected");
  const discovered = injectedOnly.filter((connector) => connector.id !== GENERIC_INJECTED_ID);
  if (discovered.length > 0) return discovered;
  return windowEthereumExists ? injectedOnly : [];
}

/** 브라우저에 window.ethereum이 있는지. */
export function hasWindowEthereum(): boolean {
  return typeof window !== "undefined" && "ethereum" in window && Boolean(window.ethereum);
}

/** 지갑에 계정을 요청한다(eth_requestAccounts). */
export function connectWallet(config: Config, connector: Connector): Promise<WalletResult> {
  return runWalletRequest(() => connect(config, { connector }));
}
