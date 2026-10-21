// 상세 조회의 처리 중 판단. 값의 원천은 컨트랙트이고 DB 배지 행은 수집기가 쓰는 사본이다.
import type { BadgeRow, BadgeStatusCode } from "@erbdi/shared";
import type { BadgeView } from "../infra/chain/chain.service.ts";

/**
 * 컨트랙트에서 읽은 배지와 DB 사본이 다른지. 사본이 없거나 신청·장비·대여자·상태 중 하나라도
 * 다르면 true이고, 상세는 컨트랙트 값을 보이며 처리 중으로 표시한다.
 * `status`는 `view.status`를 상태 코드로 바꾼 값이다.
 */
export function isBadgeCopyStale(
  copy: BadgeRow | null,
  view: BadgeView,
  status: BadgeStatusCode,
): boolean {
  return (
    copy === null ||
    copy.status !== status ||
    copy.requestId !== view.requestId ||
    copy.equipmentId !== view.equipmentId ||
    copy.borrowerAddress !== view.renter
  );
}
