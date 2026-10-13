// 발급·수령·반납 로그 해석. ABI는 @erbdi/contracts에서만 가져온다.
// 3개 외의 로그(Transfer·Locked·AdminRegistered·AdminRevoked 등)는 무시한다.
// `removed: true` 알림은 반영하지 않으므로 호출 전에 걸러낸다(수집기 문서 3.3).
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { decodeEventLog, type Hex } from "viem";
import { type LowercaseAddress, normalizeAddress } from "./normalize.ts";

/** 해석된 배지 이벤트. 주소는 소문자로 바꾼 값이다. */
export type DecodedBadgeEvent =
  | {
      readonly kind: "issued";
      readonly badgeId: bigint;
      readonly requestId: bigint;
      readonly equipmentId: bigint;
      readonly renter: LowercaseAddress;
      readonly admin: LowercaseAddress;
    }
  | {
      readonly kind: "received";
      readonly badgeId: bigint;
      readonly renter: LowercaseAddress;
    }
  | {
      readonly kind: "returned";
      readonly badgeId: bigint;
      readonly admin: LowercaseAddress;
    }
  | { readonly kind: "ignored" };

/** 해석에 필요한 로그 부분. viem 로그 객체를 그대로 넘긴다. */
export interface BadgeLogInput {
  readonly topics: readonly Hex[];
  readonly data: Hex;
}

/**
 * 로그 1개를 해석한다. 3개 이벤트가 아니면 `{ kind: "ignored" }`다.
 * 서명자(`badge_event.signer_address`): 발급 admin, 수령 renter, 반납 admin.
 */
export function decodeBadgeLog(log: BadgeLogInput): DecodedBadgeEvent {
  const [head, ...rest] = log.topics;
  if (head === undefined) {
    return { kind: "ignored" };
  }
  let decoded: ReturnType<typeof decodeEventLog<typeof erbdiBadgeAbi>>;
  try {
    decoded = decodeEventLog({ abi: erbdiBadgeAbi, topics: [head, ...rest], data: log.data });
  } catch {
    return { kind: "ignored" };
  }
  switch (decoded.eventName) {
    case "BadgeIssued":
      return {
        kind: "issued",
        badgeId: decoded.args.badgeId,
        requestId: decoded.args.requestId,
        equipmentId: decoded.args.equipmentId,
        renter: normalizeAddress(decoded.args.renter),
        admin: normalizeAddress(decoded.args.admin),
      };
    case "BadgeReceived":
      return {
        kind: "received",
        badgeId: decoded.args.badgeId,
        renter: normalizeAddress(decoded.args.renter),
      };
    case "BadgeReturned":
      return {
        kind: "returned",
        badgeId: decoded.args.badgeId,
        admin: normalizeAddress(decoded.args.admin),
      };
    default:
      return { kind: "ignored" };
  }
}

/** 해석된 이벤트의 DB 이벤트 종류 코드. `ignored`는 null이다. */
export function badgeEventTypeOf(
  decoded: DecodedBadgeEvent,
): "ISSUED" | "RECEIVED" | "RETURNED" | null {
  switch (decoded.kind) {
    case "issued":
      return "ISSUED";
    case "received":
      return "RECEIVED";
    case "returned":
      return "RETURNED";
    case "ignored":
      return null;
    default:
      throw new Error("모르는 이벤트 종류다");
  }
}

/** 해석된 이벤트의 서명자 주소. `ignored`는 null이다. */
export function signerOf(decoded: DecodedBadgeEvent): LowercaseAddress | null {
  switch (decoded.kind) {
    case "issued":
      return decoded.admin;
    case "received":
      return decoded.renter;
    case "returned":
      return decoded.admin;
    case "ignored":
      return null;
    default:
      throw new Error("모르는 이벤트 종류다");
  }
}
