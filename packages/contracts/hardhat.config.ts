import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";

// 노드(`hardhat node`)는 기본값(127.0.0.1:8545 HTTP·WebSocket, 체인 ID 31337, 자동 채굴)을 그대로 쓴다.
// 네트워크 설계 3·4절: 포크 없음, 로컬 전용. 배포 스크립트는 아래 localhost로 떠 있는 노드에 붙는다.
export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    // Hardhat 3.18.1 기본 템플릿과 같은 컴파일러 버전을 고정한다(EVM 대상은 Hardhat 기본값).
    version: "0.8.34",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    // 실행 중인 `npm run node`에 붙는다. 계정은 노드가 가진 기본 계정(eth_accounts)을 쓴다.
    localhost: {
      type: "http",
      chainType: "l1",
      url: process.env.RPC_HTTP_URL ?? "http://127.0.0.1:8545",
    },
  },
});
