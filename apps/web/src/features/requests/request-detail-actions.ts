// 신청 상세의 버튼 조건. 발급은 관리자이고 배지가 없는 신청,
// 수령 확인은 로그인 주소가 배지의 대여자이고 상태가 수령 전 승인일 때다. 관리자도 자기 신청이면 수령한다.

import type { RentalRequestDetail } from "../../lib/api-schema.ts";

export interface RequestDetailActions {
  canIssue: boolean;
  canReceive: boolean;
}

/** 신청 상세의 발급·수령 버튼을 보일지 정한다. */
export function requestDetailActions(
  isAdmin: boolean,
  detail: Pick<RentalRequestDetail, "badge" | "requester">,
  loginAddress: string,
): RequestDetailActions {
  const badge = detail.badge;
  // 대여 여부는 배지의 대여자 불일치가 없음으로 본다(API 응답 기준).
  const isRenter =
    !badge?.mismatchReasons.includes("renter") &&
    detail.requester.address.toLowerCase() === loginAddress.toLowerCase();
  return {
    canIssue: isAdmin && !badge,
    canReceive: badge?.status === "ISSUED" && isRenter,
  };
}
