// 지갑 오류의 revert 데이터를 컨트랙트 에러 이름으로 해석해 규칙 단위 문구로 바꾼다(3절 C).
// 해석만 한다. 노드에 요청을 보내지 않고, 같은 호출을 다시 시뮬레이션하지 않는다.
// 대응은 에러 이름으로만 하고, 에러 인자와 revert 원문은 화면에 보이지 않는다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { decodeErrorResult, type Hex } from "viem";
import { isUserRejection } from "../wallet/errors.ts";

/** 웹이 요청한 전환 동작. CallerIsRenter 문구를 고르는 데 쓴다. */
export type TxAction = "issue" | "receive" | "return";

/** 해석 실패·단위 밖 에러·그 밖의 지갑 오류의 문구. */
export const TX_FAILED_MESSAGE = "트랜잭션이 실패했습니다.";

/** 지갑에서 거부(4001)한 때의 문구. 컨트랙트 에러가 아니다. */
export const SIGN_REJECTED_MESSAGE = "서명을 거부했습니다.";

/**
 * 규칙 단위 문구. CallerIsRenter는 반납 확인에서만 규칙 단위 문구가 있다.
 * 발급은 본인 신청도 허용하므로(관리자가 자기 신청에 발급) 발급에서 CallerIsRenter는 나오지 않는다.
 */
export const revertUnitMessages = {
  admin: "관리자 권한이 없어 처리할 수 없습니다.",
  duplicate: "이 장비에는 이미 유효한 대여권이 있어 발급할 수 없습니다.",
  transitionReceive:
    "수령 확인을 할 수 없는 상태입니다. 수령 전 승인 상태의 대여권만 수령 확인을 할 수 있습니다.",
  transitionReturn:
    "반납 확인을 할 수 없는 상태입니다. 대여 중인 대여권만 반납 확인을 할 수 있습니다.",
  selfReturn: "본인이 대여자인 대여권은 반납 확인을 할 수 없습니다.",
} as const;

/** 규칙 단위에 드는 에러 5개. 나머지 13개는 트랜잭션 실패다. */
function unitOf(errorName: string, action: TxAction): string | null {
  switch (errorName) {
    case "NotAdmin":
      return revertUnitMessages.admin;
    case "EquipmentHasActiveBadge":
      return revertUnitMessages.duplicate;
    case "BadgeNotAwaitingReceipt":
      return revertUnitMessages.transitionReceive;
    case "BadgeNotRented":
      return revertUnitMessages.transitionReturn;
    case "CallerIsRenter":
      // 발급에서는 나오지 않는다. 나오면 규칙 단위 문구가 없으므로 null(트랜잭션 실패)로 둔다.
      return action === "return" ? revertUnitMessages.selfReturn : null;
    default:
      return null;
  }
}

function isHexData(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{8,}$/.test(value);
}

/** 지갑 오류 객체의 cause를 따라가며 revert 데이터를 찾는다. */
function* revertDataOf(error: unknown): Generator<Hex> {
  let current = error;
  for (let depth = 0; depth < 10; depth += 1) {
    if (typeof current !== "object" || current === null) return;
    if (isHexData(current)) {
      yield current;
    }
    if ("data" in current && isHexData(current.data)) {
      yield current.data;
    }
    if (!("cause" in current)) return;
    current = current.cause;
  }
}

/** revert 데이터에서 컨트랙트 에러 이름을 읽는다. 해석이 안 되면 null이다. */
export function revertErrorName(error: unknown): string | null {
  for (const data of revertDataOf(error)) {
    try {
      return decodeErrorResult({ abi: erbdiBadgeAbi, data }).errorName ?? null;
    } catch {
      // 이 후보가 아니다. 다음 후보를 본다.
    }
  }
  return null;
}

/** 트랜잭션 요청 실패를 화면 문구로 바꾼다. 해시가 없어 해시 없이 보인다. */
export function txFailureMessage(error: unknown, action: TxAction): string {
  if (isUserRejection(error)) return SIGN_REJECTED_MESSAGE;
  const name = revertErrorName(error);
  if (name !== null) {
    const message = unitOf(name, action);
    if (message !== null) return message;
  }
  return TX_FAILED_MESSAGE;
}
