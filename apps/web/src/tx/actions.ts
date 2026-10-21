// 대여권 전환 요청(지갑 설계 5.3). 웹이 API에서 받은 입력값을 지갑에 보내 서명을 요청한다.
// 지갑이 가스를 추정하고, 컨트랙트가 거부할 호출이면 이때 실패한다.
// 서명하면 지갑이 노드에 보내고 해시를 돌려준다. 받은 해시는 소문자로 바꿔 보관한다.
// wagmi의 컨트랙트 읽기·시뮬레이션·영수증 대기 훅은 쓰지 않는다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { normalizeHash } from "@erbdi/shared";
import type { Config } from "wagmi";
import { getConnection, writeContract } from "wagmi/actions";
import { REQUIRED_CHAIN_ID } from "../wallet/config.ts";
import { isUserRejection } from "../wallet/errors.ts";
import { signBlockMessages, signBlockReason } from "../wallet/sign-guard.ts";
import { contractAddress } from "./config.ts";
import { logTxFailure } from "./diagnostics.ts";
import { SIGN_REJECTED_MESSAGE, type TxAction, txFailureMessage } from "./revert.ts";
import { addTxHash } from "./storage.ts";

export type TxRequestResult =
  | { kind: "sent"; hash: string }
  | { kind: "rejected"; message: string }
  /** 지갑이 끊겼거나 체인이 달라 서명을 요청하지 않았다(지갑 설계 4절). */
  | { kind: "blocked"; message: string }
  | { kind: "failed"; message: string };

async function finish(
  config: Config,
  action: TxAction,
  context: Record<string, unknown>,
  send: () => Promise<string>,
): Promise<TxRequestResult> {
  // 끊김·체인 다름이면 지갑에 서명을 요청하지 않는다. 화면은 버튼을 숨기지만 여기서도 막는다.
  const blocked = signBlockReason(getConnection(config));
  if (blocked) return { kind: "blocked", message: signBlockMessages[blocked] };
  let hash: string;
  try {
    hash = await send();
  } catch (error) {
    if (isUserRejection(error)) return { kind: "rejected", message: SIGN_REJECTED_MESSAGE };
    logTxFailure(action, error, context);
    return { kind: "failed", message: txFailureMessage(error, action) };
  }
  const lower = normalizeHash(hash);
  addTxHash(lower);
  return { kind: "sent", hash: lower };
}

function params() {
  return { abi: erbdiBadgeAbi, address: contractAddress(), chainId: REQUIRED_CHAIN_ID } as const;
}

/** 발급 트랜잭션을 요청한다. 입력값은 GET /requests/{id}/issue-input 그대로다. */
export function requestIssue(
  config: Config,
  input: { requestId: string; equipmentId: string; renter: `0x${string}` },
): Promise<TxRequestResult> {
  return finish(config, "issue", { ...input }, () =>
    writeContract(config, {
      ...params(),
      functionName: "issueBadge",
      args: [BigInt(input.requestId), BigInt(input.equipmentId), input.renter],
    }),
  );
}

/** 수령 확인 트랜잭션을 요청한다. */
export function requestReceive(config: Config, badgeId: string): Promise<TxRequestResult> {
  return finish(config, "receive", { badgeId }, () =>
    writeContract(config, { ...params(), functionName: "receiveBadge", args: [BigInt(badgeId)] }),
  );
}

/** 반납 확인 트랜잭션을 요청한다. */
export function requestReturn(config: Config, badgeId: string): Promise<TxRequestResult> {
  return finish(config, "return", { badgeId }, () =>
    writeContract(config, { ...params(), functionName: "returnBadge", args: [BigInt(badgeId)] }),
  );
}
