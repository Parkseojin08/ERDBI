// 시험 전송의 공통 로직 (개발자 실행: scripts/send-tx.ts, 테스트: test/SendTx.ts).
// Hardhat 노드는 가스를 지정한 호출이 revert하거나 가스가 모자라면 그 트랜잭션을 블록에 넣고도
// eth_sendTransaction 응답으로 오류를 돌려준다. 응답에 트랜잭션 해시가 없으므로, 보낸 계정의
// nonce가 늘었는지 보고 늘었으면 새 블록에서 그 계정·nonce의 트랜잭션을 찾아 영수증을 읽는다.
// nonce가 그대로면 블록에 들어가지 않은 것이다(가스 추정 단계 거부, 기본 가스 미달 등).
// 이 코드는 개발자 실행 예외이며 서비스 코드(API·수집기·웹)는 쓰지 않는다.
import type { PublicClient, WalletClient } from "@nomicfoundation/hardhat-viem/types";
import { type Address, type Hash, type Hex, isHash, type TransactionReceipt } from "viem";

export interface SendRequest {
  to: Address;
  data: Hex;
  /** 가스 한도. null이면 노드가 추정한다(추정 단계에서 revert하면 전송되지 않는다). */
  gas: bigint | null;
}

export type SendOutcome =
  | {
      mined: true;
      /** 트랜잭션 해시 (소문자) */
      hash: Hash;
      receipt: TransactionReceipt;
      /** 전송 호출이 오류를 돌려줬으면 그 내용, 아니면 null */
      nodeError: string | null;
    }
  | {
      mined: false;
      /** 전송은 받아들여졌지만 영수증을 얻지 못한 경우의 해시 (소문자), 없으면 null */
      hash: Hash | null;
      nodeError: string;
    };

/** 오류에서 노드가 준 원인 문장을 꺼낸다(viem 오류의 details → shortMessage → message 순). */
export function nodeErrorText(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    if ("details" in error && typeof error.details === "string" && error.details !== "") {
      return error.details;
    }
    if (
      "shortMessage" in error &&
      typeof error.shortMessage === "string" &&
      error.shortMessage !== ""
    ) {
      return error.shortMessage;
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/** 해시를 소문자로 바꾼다. 서비스는 해시를 소문자로 저장·비교한다(공통 규칙). */
function toLowerHash(hash: Hash): Hash {
  const lowered = hash.toLowerCase();
  if (!isHash(lowered)) throw new Error(`해시 형식이 아니다: ${hash}`);
  return lowered;
}

/**
 * 트랜잭션을 보내고 채굴 여부를 판정한다. 채굴됐으면 상태(success/reverted)와 무관하게
 * 해시와 영수증을 돌려주고, 채굴되지 않았으면 원인을 돌려준다. 던지지 않는다(조회 오류 제외).
 */
export async function sendAndLocate(
  publicClient: PublicClient,
  wallet: WalletClient,
  request: SendRequest,
): Promise<SendOutcome> {
  const sender = wallet.account.address;
  const nonceBefore = await publicClient.getTransactionCount({
    address: sender,
    blockTag: "pending",
  });
  const blockBefore = await publicClient.getBlockNumber();

  let hash: Hash;
  try {
    hash =
      request.gas === null
        ? await wallet.sendTransaction({
            to: request.to,
            data: request.data,
            account: wallet.account,
          })
        : await wallet.sendTransaction({
            to: request.to,
            data: request.data,
            account: wallet.account,
            gas: request.gas,
            maxFeePerGas: 10_000_000_000n,
            maxPriorityFeePerGas: 1_000_000_000n,
          });
  } catch (error) {
    const nodeError = nodeErrorText(error);
    const nonceAfter = await publicClient.getTransactionCount({
      address: sender,
      blockTag: "latest",
    });
    if (nonceAfter <= nonceBefore) {
      return { mined: false, hash: null, nodeError };
    }
    const latest = await publicClient.getBlockNumber();
    for (let number = blockBefore + 1n; number <= latest; number += 1n) {
      const block = await publicClient.getBlock({ blockNumber: number, includeTransactions: true });
      const found = block.transactions.find(
        (tx) => tx.from.toLowerCase() === sender.toLowerCase() && tx.nonce === nonceBefore,
      );
      if (found !== undefined) {
        const receipt = await publicClient.getTransactionReceipt({ hash: found.hash });
        return { mined: true, hash: toLowerHash(found.hash), receipt, nodeError };
      }
    }
    return {
      mined: false,
      hash: null,
      nodeError: `${nodeError} (nonce는 늘었지만 블록 ${blockBefore + 1n}~${latest}에서 트랜잭션을 찾지 못했다)`,
    };
  }

  try {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    return { mined: true, hash: toLowerHash(hash), receipt, nodeError: null };
  } catch (error) {
    return { mined: false, hash: toLowerHash(hash), nodeError: nodeErrorText(error) };
  }
}
