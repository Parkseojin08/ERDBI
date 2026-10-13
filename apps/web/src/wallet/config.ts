// wagmi 설정(웹 앱 설계 4.2). 체인은 hardhat(31337) 하나, 커넥터는 injected만 쓴다.
// http 설정은 wagmi가 요구하는 값일 뿐이고, 웹은 노드를 직접 읽지 않는다.
// 컨트랙트 읽기·시뮬레이션·영수증 대기 훅은 쓰지 않는다.

import { hardhat } from "viem/chains";
import { type Config, type CreateConnectorFn, createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";

/** 서명에 필요한 체인. 지갑의 체인이 이 값이 아니면 서명 요청을 막는다. */
export const REQUIRED_CHAIN = hardhat;
export const REQUIRED_CHAIN_ID = hardhat.id;

export interface WalletConfigOptions {
  /** 시험에서 가짜 지갑을 넣을 때만 쓴다. 기본은 injected() 하나다. */
  connectors?: CreateConnectorFn[];
  /** EIP-6963 지갑 탐색. 기본은 켬이다. */
  multiInjectedProviderDiscovery?: boolean;
}

export function createWalletConfig(options: WalletConfigOptions = {}): Config {
  return createConfig({
    chains: [hardhat],
    connectors: options.connectors ?? [injected()],
    multiInjectedProviderDiscovery: options.multiInjectedProviderDiscovery ?? true,
    transports: { [hardhat.id]: http(hardhat.rpcUrls.default.http[0]) },
  });
}

/** 앱이 쓰는 wagmi 설정. */
export const walletConfig = createWalletConfig();

declare module "wagmi" {
  interface Register {
    config: typeof walletConfig;
  }
}
