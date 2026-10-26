// 노드 읽기(조회·구독 제외). viem HTTP로 읽기만 한다.
// 수집기는 서명하지 않고 키를 보관하지 않는다. 지갑 클라이언트를 만들지 않는다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import {
  type LowercaseAddress,
  type LowercaseHash,
  normalizeAddress,
  normalizeHash,
} from "@erbdi/shared";
import {
  BaseError,
  BlockNotFoundError,
  ContractFunctionRevertedError,
  createPublicClient,
  type Hex,
  http,
  type PublicClient,
} from "viem";

/** HTTP 읽기 클라이언트. 시간 제한을 넘기면 실패하고 다시 시도하지 않는다. */
export function createHttpChainClient(rpcHttpUrl: string, timeoutMs: number): PublicClient {
  return createPublicClient({
    transport: http(rpcHttpUrl, { timeout: timeoutMs, retryCount: 0 }),
  });
}

/** 블록 번호·해시. */
export interface ChainBlockPointer {
  readonly number: number;
  readonly hash: LowercaseHash;
}

/** 가장 최근 블록의 번호·해시. */
export async function getLatestBlock(client: PublicClient): Promise<ChainBlockPointer> {
  const block = await client.getBlock({ blockTag: "latest" });
  return {
    number: Number(block.number),
    hash: normalizeHash(block.hash),
  };
}

/**
 * 확정 블록(최신 블록에서 확인 대기 수만큼 전). K가 0보다 클 때의 구독 처리는 범위 밖이다.
 * 대기 수보다 체인이 짧으면 0번 블록이다.
 */
export function confirmedBlockNumber(latest: number, confirmations: number): number {
  return Math.max(0, latest - confirmations);
}

/** 지정 번호 블록의 번호·해시. */
async function readBlockPointer(
  client: PublicClient,
  blockNumber: number,
): Promise<ChainBlockPointer> {
  const block = await client.getBlock({ blockNumber: BigInt(blockNumber) });
  return {
    number: Number(block.number),
    hash: normalizeHash(block.hash),
  };
}

/**
 * 읽기 전에 블록 조회로 정하는 확정 끝 블록의 번호·해시(6.1의 4, 6.2의 2).
 * 그 응답의 번호·해시를 그대로 쓴다(반영 뒤 다시 조회하지 않는다).
 */
export async function getConfirmedBlock(
  client: PublicClient,
  confirmations: number,
): Promise<ChainBlockPointer> {
  const latest = await getLatestBlock(client);
  const blockNumber = confirmedBlockNumber(latest.number, confirmations);
  if (blockNumber === latest.number) {
    return latest;
  }
  return readBlockPointer(client, blockNumber);
}

/** 같은 번호 블록의 해시(소문자). 블록이 없으면 null이다(초기화 감지용). */
export async function getBlockHash(
  client: PublicClient,
  blockNumber: number,
): Promise<LowercaseHash | null> {
  try {
    const block = await client.getBlock({ blockNumber: BigInt(blockNumber) });
    return normalizeHash(block.hash);
  } catch (error) {
    if (error instanceof BlockNotFoundError) {
      return null;
    }
    throw error;
  }
}

/** 블록 시각. 블록이 없으면 null이다. */
export async function getBlockTime(
  client: PublicClient,
  blockNumber: number,
): Promise<Date | null> {
  try {
    const block = await client.getBlock({ blockNumber: BigInt(blockNumber) });
    return new Date(Number(block.timestamp) * 1000);
  } catch (error) {
    if (error instanceof BlockNotFoundError) {
      return null;
    }
    throw error;
  }
}

/** getLogs·구독 알림의 공통 로그 부분. */
export interface ChainLog {
  readonly address: LowercaseAddress;
  readonly blockHash: LowercaseHash;
  readonly blockNumber: number;
  readonly transactionHash: LowercaseHash;
  readonly logIndex: number;
  readonly topics: readonly Hex[];
  readonly data: Hex;
  /** 되돌려진 로그다. 반영하지 않는다. */
  readonly removed: boolean;
  /** 노드가 준 블록 시각(없을 수 있다. 없으면 블록 조회로 채운다). */
  readonly blockTimestamp: Date | null;
}

function toChainLog(log: {
  readonly address: string;
  readonly blockHash: Hex | null;
  readonly blockNumber: bigint | null;
  readonly transactionHash: Hex | null;
  readonly logIndex: number | null;
  readonly topics: readonly Hex[];
  readonly data: Hex;
  readonly removed: boolean;
  readonly blockTimestamp?: bigint | null;
}): ChainLog | null {
  if (
    log.blockHash === null ||
    log.blockNumber === null ||
    log.transactionHash === null ||
    log.logIndex === null
  ) {
    return null;
  }
  return {
    address: normalizeAddress(log.address),
    blockHash: normalizeHash(log.blockHash),
    blockNumber: Number(log.blockNumber),
    transactionHash: normalizeHash(log.transactionHash),
    logIndex: log.logIndex,
    topics: log.topics,
    data: log.data,
    removed: log.removed,
    blockTimestamp:
      log.blockTimestamp === undefined || log.blockTimestamp === null
        ? null
        : new Date(Number(log.blockTimestamp) * 1000),
  };
}

/**
 * 누락 복구·정합성 확인용 로그 조회. 결과는 블록 번호, 로그 인덱스 순이다.
 * 확정되지 않은 로그(번호·해시 없음)는 버린다.
 */
export async function fetchLogs(
  client: PublicClient,
  contractAddress: LowercaseAddress,
  fromBlock: number,
  toBlock: number,
): Promise<ChainLog[]> {
  if (toBlock < fromBlock) {
    return [];
  }
  const logs = await client.getLogs({
    address: contractAddress,
    fromBlock: BigInt(fromBlock),
    toBlock: BigInt(toBlock),
  });
  const parsed: ChainLog[] = [];
  for (const log of logs) {
    const chainLog = toChainLog({
      address: log.address,
      blockHash: log.blockHash,
      blockNumber: log.blockNumber,
      transactionHash: log.transactionHash,
      logIndex: log.logIndex,
      topics: log.topics,
      data: log.data,
      removed: log.removed,
      blockTimestamp: log.blockTimestamp,
    });
    if (chainLog !== null) {
      parsed.push(chainLog);
    }
  }
  return parsed;
}

/**
 * 로그의 블록 시각을 채운다. 로그에 시각이 있으면 쓰고
 * 없으면 블록을 조회한다(블록 단위로 묶어 한 번씩만 조회한다).
 */
export async function resolveBlockTimes(
  client: PublicClient,
  logs: readonly ChainLog[],
): Promise<Map<number, Date>> {
  const times = new Map<number, Date>();
  for (const log of logs) {
    if (times.has(log.blockNumber)) {
      continue;
    }
    if (log.blockTimestamp !== null) {
      times.set(log.blockNumber, log.blockTimestamp);
      continue;
    }
    const time = await getBlockTime(client, log.blockNumber);
    if (time === null) {
      throw new Error(`블록이 없다: ${log.blockNumber}`);
    }
    times.set(log.blockNumber, time);
  }
  return times;
}

/** 컨트랙트 배지 조회 결과. */
export interface ChainBadgeView {
  readonly requestId: bigint;
  readonly equipmentId: bigint;
  readonly renter: LowercaseAddress;
  /** 컨트랙트 enum 숫자. */
  readonly status: number;
}

/**
 * getBadge의 BadgeNotFound 되돌림인지(수집기 문서 4.9: 되돌림을 "배지 없음"으로 처리).
 * viem readContract는 시간 초과·연결 오류도 ContractFunctionExecutionError로 감싸므로
 * 원인을 따라가 되돌림 오류를 찾고, 그 오류 이름까지 본다.
 */
function isBadgeNotFound(error: unknown): boolean {
  if (!(error instanceof BaseError)) {
    return false;
  }
  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  return (
    reverted instanceof ContractFunctionRevertedError &&
    reverted.data?.errorName === "BadgeNotFound"
  );
}

/**
 * 배지의 현재 상태 조회. 없는 배지(BadgeNotFound 되돌림)만 null이다.
 * 블록 번호를 지정하면 그 시점 값을 돌려준다. 시간 초과·연결 실패·다른 되돌림은 그대로 던진다.
 * 호출자는 노드 요청 실패로 보고 재연결한다(4.7).
 */
export async function readBadgeView(
  client: PublicClient,
  contractAddress: LowercaseAddress,
  badgeId: bigint,
  blockNumber?: number,
): Promise<ChainBadgeView | null> {
  try {
    const view = await client.readContract({
      address: contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "getBadge",
      args: [badgeId],
      blockNumber: blockNumber === undefined ? undefined : BigInt(blockNumber),
    });
    return {
      requestId: view.requestId,
      equipmentId: view.equipmentId,
      renter: normalizeAddress(view.renter),
      status: view.status,
    };
  } catch (error) {
    if (isBadgeNotFound(error)) {
      return null;
    }
    throw error;
  }
}

/** 체인 ID 조회. */
export async function getChainId(client: PublicClient): Promise<number> {
  return client.getChainId();
}

/**
 * 트랜잭션의 보낸 주소(from, 소문자). 발급·반납 이벤트의 서명자(관리자)다.
 * 조회에 실패하면 던진다. 값을 추측해 넣지 않고, 호출자가 처리를 멈춰 재시도한다.
 */
export async function getTransactionSender(
  client: PublicClient,
  txHash: LowercaseHash,
): Promise<LowercaseAddress> {
  const transaction = await client.getTransaction({ hash: txHash });
  return normalizeAddress(transaction.from);
}
