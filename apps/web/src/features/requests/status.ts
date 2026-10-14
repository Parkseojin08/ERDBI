// 신청 상태의 화면 표기와 신청 관련 검색 파라미터. 상태 값은 API 명세 그대로다.

import { type RequestStatus, requestStatuses } from "../../lib/api-schema.ts";
import { parsePage } from "../../lib/pagination.ts";

export const statusLabels: Record<RequestStatus, string> = {
  REQUESTED: "신청",
  ISSUED: "수령 전 승인",
  RENTED: "대여 중",
  RETURNED: "반납 확인됨",
};

/** 반납 상태의 덧붙임. 배지와 트랜잭션은 확인 행위의 기록이다. */
export const returnedNote = "이용 이력, 권한 종료";

/** 이력의 전환 종류 표기(이벤트 종류 코드). 화면에는 확인 행위로 쓴다. */
export const historyTypeLabels: Record<"ISSUED" | "RECEIVED" | "RETURNED", string> = {
  ISSUED: "발급",
  RECEIVED: "수령 확인",
  RETURNED: "반납 확인",
};

export function isRequestStatus(value: unknown): value is RequestStatus {
  return requestStatuses.some((status) => status === value);
}

export interface RequestSearch {
  status?: RequestStatus;
  page?: number;
}

/** 신청 목록의 검색 파라미터(?status=&page=). 모르는 상태는 전체로 본다. */
export function parseRequestSearch(raw: Record<string, unknown>): RequestSearch {
  const result: RequestSearch = {};
  if (isRequestStatus(raw.status)) result.status = raw.status;
  const page = parsePage(raw.page);
  if (page > 1) result.page = page;
  return result;
}
