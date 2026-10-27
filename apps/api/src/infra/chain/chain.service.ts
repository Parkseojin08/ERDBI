// 노드 연결(백엔드 API 설계 3절): viem HTTP로 읽기만 한다.
// API는 트랜잭션에 서명하지 않고 키를 보관하지 않는다. 지갑 클라이언트를 만들지 않는다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import {
  decodeBadgeLog,
  isLowercaseAddress,
  type LowercaseAddress,
  type LowercaseHash,
  normalizeHash,
} from "@erbdi/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  createPublicClient,
  type Hex,
  http,
  type PublicClient,
} from "viem";
import { ProblemException } from "../../common/problem/problem.ts";
import { APP_CONFIG, type AppConfig } from "../../config/config.ts";

/** 노드 요청 시간 제한. 로컬 노드라 짧게 두고 다시 시도하지 않는다. */
const RPC_TIMEOUT_MS = 5000;

/** 서비스가 쓰는 노드 읽기 동작. 시험 대역이 이 모양을 구현한다. */
export type ChainReads = Pick<
  ChainService,
  | "isAdmin"
  | "badgeIdByRequest"
  | "activeBadgeIdByEquipment"
  | "badgeOf"
  | "transactionOf"
  | "receiptOf"
  | "blockNumber"
  | "blockHashOf"
  | "badgeLogs"
>;
/** `getBadge`가 돌려주는 배지 1건. 식별자는 문자열로 주고받는다. */
export interface BadgeView {
  readonly requestId: string;
  readonly equipmentId: string;
  readonly renter: LowercaseAddress;
  /** 컨트랙트 enum 숫자(None 0, Issued 1, Rented 2, Returned 3). 대응은 @erbdi/shared다 */
  readonly status: number;
}

/** 트랜잭션 판정에 쓰는 로그 1건. 발급·수령·반납이 아니면 kind가 ignored다 */
export interface BadgeLogEntry {
  readonly txHash: LowercaseHash;
  readonly logIndex: number;
  readonly blockNumber: number;
  readonly kind: "issued" | "received" | "returned" | "ignored";
  readonly badgeId: string | null;
  readonly requestId: string | null;
  readonly equipmentId: string | null;
  /** 발급 로그의 대여자 주소(소문자). 수령·반납·무관 로그는 null */
  readonly renter: LowercaseAddress | null;
}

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
   * 신청의 배지 식별자 조회(스마트 계약 설계 3절 badgeByRequest). 없으면 0n이다.
   * 노드나 컨트랙트를 읽지 못하면 chain-unavailable(503)이다.
   */
  async badgeIdByRequest(requestId: bigint): Promise<bigint> {
    try {
      return await this.client.readContract({
        address: this.config.contractAddress,
        abi: erbdiBadgeAbi,
        functionName: "badgeByRequest",
        args: [requestId],
      });
    } catch (error) {
      this.logger.error(`badgeByRequest 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /**
   * 장비의 유효 배지 식별자 조회(activeBadgeByEquipment). 없으면 0n이다.
   * 노드나 컨트랙트를 읽지 못하면 chain-unavailable(503)이다.
   */
  async activeBadgeIdByEquipment(equipmentId: bigint): Promise<bigint> {
    try {
      return await this.client.readContract({
        address: this.config.contractAddress,
        abi: erbdiBadgeAbi,
        functionName: "activeBadgeByEquipment",
        args: [equipmentId],
      });
    } catch (error) {
      this.logger.error(`activeBadgeByEquipment 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /**
   * 배지 1건 조회(getBadge). 없는 배지는 되돌리므로 null이다.
   * 되돌림이 아닌 실패(노드·컨트랙트 읽기 실패)는 chain-unavailable(503)이다.
   */
  async badgeOf(badgeId: bigint): Promise<BadgeView | null> {
    let view: { requestId: bigint; equipmentId: bigint; renter: string; status: number };
    try {
      view = await this.client.readContract({
        address: this.config.contractAddress,
        abi: erbdiBadgeAbi,
        functionName: "getBadge",
        args: [badgeId],
      });
    } catch (error) {
      if (isReverted(error)) {
        return null;
      }
      this.logger.error(`getBadge 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
    const renter = view.renter.toLowerCase();
    if (!isLowercaseAddress(renter)) {
      this.logger.error("getBadge가 주소 형식이 아닌 대여자를 돌려줬다");
      throw new ProblemException("chain-unavailable");
    }
    return {
      requestId: view.requestId.toString(),
      equipmentId: view.equipmentId.toString(),
      renter,
      status: view.status,
    };
  }

  /** 트랜잭션 조회. 노드에 없으면 null이다. 읽지 못하면 chain-unavailable이다. */
  async transactionOf(hash: LowercaseHash): Promise<{ blockNumber: bigint | null } | null> {
    try {
      const transaction = await this.client.getTransaction({ hash });
      return { blockNumber: transaction.blockNumber };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      this.logger.error(`트랜잭션 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /**
   * 영수증 조회. 아직 채굴되지 않았으면 null이다.
   * 대문자 해시로도 영수증을 돌려주는 노드지만 호출하는 쪽이 소문자로 바꾼다.
   */
  async receiptOf(
    hash: LowercaseHash,
  ): Promise<{ status: "success" | "reverted"; logs: readonly BadgeLogEntry[] } | null> {
    let receipt: {
      status: "success" | "reverted";
      logs: readonly { address: string; topics: readonly Hex[]; data: Hex; logIndex: number }[];
      blockNumber: bigint;
    } | null;
    try {
      receipt = await this.client.getTransactionReceipt({ hash });
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      this.logger.error(`영수증 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
    return {
      status: receipt.status,
      // 이 컨트랙트 주소의 로그만 센다(관리자 등록·해제 같은 다른 트랜잭션은 대상 아님).
      logs: receipt.logs
        .filter((log) => log.address.toLowerCase() === this.config.contractAddress)
        .map((log) => toBadgeLogEntry(hash, receipt.blockNumber, log)),
    };
  }

  /**
   * 최신 블록 번호. 읽지 못하면 chain-unavailable이다.
   * 목록·통계의 처리 중 판단은 "최신 블록까지" 읽어야 하므로(백엔드 API 설계 4.6절) 캐시를 끈다.
   * viem은 getBlockNumber 결과를 기본 4초(pollingInterval) 캐시해, 발급 직후 처리 중이 최대 4초 늦게 켜진다.
   * 다른 노드 읽기(readContract·getBlock·getLogs·영수증)는 viem이 캐시하지 않는다.
   */
  async blockNumber(): Promise<bigint> {
    try {
      return await this.client.getBlockNumber({ cacheTime: 0 });
    } catch (error) {
      this.logger.error(`블록 번호 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /** 그 번호 블록의 해시(소문자). 블록이 없으면 null이다. */
  async blockHashOf(blockNumber: bigint): Promise<LowercaseHash | null> {
    try {
      const block = await this.client.getBlock({ blockNumber });
      return toLowercaseHash(block.hash);
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      this.logger.error(`블록 해시 조회 실패: ${describeError(error)}`);
      throw new ProblemException("chain-unavailable");
    }
  }

  /**
   * 그 구간 블록의 발급·수령·반납 로그를 한 번에 읽는다(목록·통계의 처리 중 판단, 7.6절).
   * 이 컨트랙트 주소의 로그만 보고 Transfer·Locked 등은 kind가 ignored다.
   */
  async badgeLogs(fromBlock: bigint, toBlock: bigint): Promise<readonly BadgeLogEntry[]> {
    try {
      const logs = await this.client.getLogs({
        address: this.config.contractAddress,
        fromBlock,
        toBlock,
      });
      return logs
        .filter((log) => log.transactionHash !== null && log.blockNumber !== null)
        .map((log) =>
          toBadgeLogEntry(toLowercaseHash(log.transactionHash ?? ""), log.blockNumber ?? 0n, {
            address: log.address,
            topics: log.topics,
            data: log.data,
            logIndex: log.logIndex,
          }),
        );
    } catch (error) {
      this.logger.error(`로그 조회 실패: ${describeError(error)}`);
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

/** 컨트랙트 되돌림(BadgeNotFound 등)인지. 원인을 따라가며 본다. */
function isReverted(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 10; depth += 1) {
    if (current instanceof ContractFunctionRevertedError) {
      return true;
    }
    if (typeof current !== "object" || current === null || !(current instanceof Error)) {
      return false;
    }
    if (current instanceof ContractFunctionExecutionError) {
      current = current.cause;
      continue;
    }
    return false;
  }
  return false;
}

/** 노드에 대상(트랜잭션·영수증·블록)이 없는 응답인지. null을 돌려주는 경우다. */
function isNotFound(error: unknown): boolean {
  if (error instanceof Error) {
    // viem은 없는 해시의 조회를 TransactionNotFoundError·TransactionReceiptNotFoundError,
    // 없는 블록을 BlockNotFoundError로 낸다. 이름으로만 구분하고 내용은 로그에 남기지 않는다.
    return (
      error.name === "TransactionNotFoundError" ||
      error.name === "TransactionReceiptNotFoundError" ||
      error.name === "BlockNotFoundError"
    );
  }
  return false;
}

/** 노드가 준 해시를 소문자로 바꾼다. 형식이 아니면 노드가 깨진 것이므로 chain-unavailable이다. */
function toLowercaseHash(value: string): LowercaseHash {
  try {
    return normalizeHash(value);
  } catch {
    throw new ProblemException("chain-unavailable");
  }
}

/** 영수증·getLogs의 로그 1건을 판정에 쓰는 모양으로 바꾼다. 다른 주소 로그는 ignored다. */
function toBadgeLogEntry(
  txHash: LowercaseHash,
  blockNumber: bigint,
  log: { address: string; topics: readonly Hex[]; data: Hex; logIndex: number },
): BadgeLogEntry {
  const base = { txHash, logIndex: log.logIndex, blockNumber: Number(blockNumber) };
  const decoded = decodeBadgeLog({ topics: log.topics, data: log.data });
  switch (decoded.kind) {
    case "issued":
      return {
        ...base,
        kind: "issued",
        badgeId: decoded.badgeId.toString(),
        requestId: decoded.requestId.toString(),
        equipmentId: decoded.equipmentId.toString(),
        renter: decoded.renter,
      };
    case "received":
      return {
        ...base,
        kind: "received",
        badgeId: decoded.badgeId.toString(),
        requestId: null,
        equipmentId: null,
        renter: null,
      };
    case "returned":
      return {
        ...base,
        kind: "returned",
        badgeId: decoded.badgeId.toString(),
        requestId: null,
        equipmentId: null,
        renter: null,
      };
    default:
      return {
        ...base,
        kind: "ignored",
        badgeId: null,
        requestId: null,
        equipmentId: null,
        renter: null,
      };
  }
}
