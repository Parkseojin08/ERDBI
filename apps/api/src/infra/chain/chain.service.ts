// 노드 연결(백엔드 API 설계 3절): viem HTTP로 읽기만 한다.
// API는 트랜잭션에 서명하지 않고 키를 보관하지 않는다. 지갑 클라이언트를 만들지 않는다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import type { LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { createPublicClient, http, type PublicClient } from "viem";
import { ProblemException } from "../../common/problem.ts";
import { APP_CONFIG, type AppConfig } from "../../config/config.ts";

/** 노드 요청 시간 제한. 로컬 노드라 짧게 두고 다시 시도하지 않는다. */
const RPC_TIMEOUT_MS = 5000;

@Injectable()
export class ChainService {
  private readonly logger = new Logger(ChainService.name);
  private readonly client: PublicClient;
  private readonly config: AppConfig;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.config = config;
    this.client = createPublicClient({
      transport: http(config.rpcHttpUrl, { timeout: RPC_TIMEOUT_MS, retryCount: 0 }),
    });
  }

  /**
   * 컨트랙트 관리자 확인 조회(스마트 계약 설계 3.1 isAdmin).
   * 관리자 여부는 DB에 두지 않으므로 필요할 때마다 부른다. 해제가 바로 반영된다.
   * 노드나 컨트랙트를 읽지 못하면 chain-unavailable(503)이다.
   */
  async isAdmin(account: LowercaseAddress): Promise<boolean> {
    try {
      return await this.client.readContract({
        address: this.config.contractAddress,
        abi: erbdiBadgeAbi,
        functionName: "isAdmin",
        args: [account],
      });
    } catch (error) {
      this.logger.error(`isAdmin 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /**
   * 시작할 때 노드 상태를 로그로 남긴다. 실패해도 API는 뜬다
   * (로그인 nonce 발급처럼 노드가 필요 없는 기능이 있고, 노드는 나중에 떠도 된다).
   */
  async logStatus(): Promise<void> {
    try {
      const chainId = await this.client.getChainId();
      if (chainId !== this.config.chainId) {
        this.logger.warn(`노드의 체인 ID가 ${chainId}이다(설정값 ${this.config.chainId})`);
        return;
      }
      const code = await this.client.getCode({ address: this.config.contractAddress });
      if (code === undefined || code === "0x") {
        this.logger.warn(
          `컨트랙트가 없다: ${this.config.contractAddress} (npm run contract:deploy 필요)`,
        );
        return;
      }
      this.logger.log(`노드 연결: 체인 ID ${chainId}, 컨트랙트 ${this.config.contractAddress}`);
    } catch (error) {
      this.logger.warn(
        `노드에 연결하지 못했다(${this.config.rpcHttpUrl}): ${describeError(error)}`,
      );
    }
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return "shortMessage" in error && typeof error.shortMessage === "string"
      ? error.shortMessage
      : error.message;
  }
  return String(error);
}
