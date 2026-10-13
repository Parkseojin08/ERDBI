// DB 배지 상태 코드·컨트랙트 숫자 대응·행 타입.
// 수집기 문서 4.3, DB 테이블 목록 3.4~3.6: DB 상태 코드는 ISSUED·RENTED·RETURNED이고
// 컨트랙트 enum 숫자(None 0, Issued 1, Rented 2, Returned 3)와 대응한다.
// 상태 코드와 이벤트 종류 코드는 서로 다른 enum이다(RECEIVED는 이벤트에만, RENTED는 상태에만 있다).
import { badgeStatus } from "@erbdi/contracts";

/** DB `badge.status` 코드. */
export const badgeStatusCodes = ["ISSUED", "RENTED", "RETURNED"] as const;

/** DB `badge.status` 코드. */
export type BadgeStatusCode = (typeof badgeStatusCodes)[number];

/** DB `badge_event.event_type` 코드. */
export const badgeEventTypes = ["ISSUED", "RECEIVED", "RETURNED"] as const;

/** DB `badge_event.event_type` 코드. */
export type BadgeEventType = (typeof badgeEventTypes)[number];

/**
 * 컨트랙트 상태 숫자(`getBadge`의 status)를 DB 상태 코드로 바꾼다.
 * 0(None, 배지 없음)과 범위 밖 값은 null이다.
 */
export function badgeStatusCodeFromContract(status: number): BadgeStatusCode | null {
  switch (status) {
    case badgeStatus.Issued:
      return "ISSUED";
    case badgeStatus.Rented:
      return "RENTED";
    case badgeStatus.Returned:
      return "RETURNED";
    default:
      return null;
  }
}

/** DB 상태 코드를 컨트랙트 상태 숫자로 바꾼다. */
export function badgeStatusCodeToContract(code: BadgeStatusCode): number {
  switch (code) {
    case "ISSUED":
      return badgeStatus.Issued;
    case "RENTED":
      return badgeStatus.Rented;
    case "RETURNED":
      return badgeStatus.Returned;
    default:
      throw new Error("모르는 배지 상태 코드다");
  }
}

/**
 * 현재 DB 상태에 그 이벤트를 반영할 수 있는지 검사한다(수집기 문서 4.2 전환 검사).
 * DB에 행이 없으면 current는 null이다.
 */
export function isValidTransition(
  current: BadgeStatusCode | null,
  eventType: BadgeEventType,
): boolean {
  switch (eventType) {
    case "ISSUED":
      return current === null;
    case "RECEIVED":
      return current === "ISSUED";
    case "RETURNED":
      return current === "RENTED";
    default:
      throw new Error("모르는 이벤트 종류 코드다");
  }
}

/** DB `badge` 행. 식별자는 uint256이라 문자열로 주고받는다(NUMERIC(78,0)). */
export interface BadgeRow {
  readonly id: string;
  readonly requestId: string;
  readonly equipmentId: string;
  readonly borrowerAddress: string;
  readonly status: BadgeStatusCode;
  readonly issuedAt: Date | null;
  readonly receivedAt: Date | null;
  readonly returnedAt: Date | null;
  readonly issuerAddress: string | null;
}

/** DB `badge_event` 행. */
export interface BadgeEventRow {
  readonly txHash: string;
  readonly logIndex: number;
  readonly eventType: BadgeEventType;
  readonly badgeId: string;
  readonly signerAddress: string;
  readonly blockNumber: number;
  readonly blockTime: Date;
}

/** DB `sync_state` 행(1행만, id = 1). 블록 번호·해시는 함께 비어 있거나 함께 있다. */
export interface SyncStateRow {
  readonly chainId: number;
  readonly contractAddress: string;
  readonly checkedBlockNumber: number | null;
  readonly checkedBlockHash: string | null;
  readonly lastAppliedBlockNumber: number | null;
  readonly lastAppliedBlockHash: string | null;
  readonly runToken: string;
}
