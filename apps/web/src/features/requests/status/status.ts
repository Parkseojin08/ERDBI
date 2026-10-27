// 신청 상태의 화면 표기와 신청 관련 검색 파라미터. 상태 값은 API 명세 그대로다.

import { parseDepartmentFilter } from "@/features/requests/departments.ts";
import { type RequestStatus, requestStatuses } from "@/lib/api-schema.ts";
import { parsePage } from "@/lib/pagination.ts";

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
  /** 대상자(users.id, UUID). 관리자 화면에서만 쓴다. */
  renterId?: string;
  /** 신청자 부서(앞뒤 공백을 없앤 값). 관리자 화면에서만 쓴다. */
  department?: string;
  page?: number;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 신청 목록의 검색 파라미터(?status=&renterId=&department=&page=). 모르는 상태는 전체로 본다.
 * renterId는 형식이 맞을 때만 받는다(소문자로 바꿔 쓴다). department는 앞뒤 공백을 없애고
 * 빈 값·너무 긴 값은 전체로 본다.
 */
export function parseRequestSearch(raw: Record<string, unknown>): RequestSearch {
  const result: RequestSearch = {};
  if (isRequestStatus(raw.status)) result.status = raw.status;
  if (typeof raw.renterId === "string") {
    const renterId = raw.renterId.trim().toLowerCase();
    if (uuidPattern.test(renterId)) result.renterId = renterId;
  }
  const department = parseDepartmentFilter(raw.department);
  if (department !== undefined) result.department = department;
  const page = parsePage(raw.page);
  if (page > 1) result.page = page;
  return result;
}

/** 거름(상태·대상자·부서)을 바꾼 뒤의 검색 값. 값이 없는 거름은 빼고 쪽 번호는 지운다(1쪽). */
export function requestFilterSearch(
  next: Pick<RequestSearch, "status" | "renterId" | "department">,
): RequestSearch {
  const department = parseDepartmentFilter(next.department);
  return {
    ...(next.status ? { status: next.status } : {}),
    ...(next.renterId ? { renterId: next.renterId } : {}),
    ...(department === undefined ? {} : { department }),
  };
}

/** 목록이 비었을 때의 안내 문구. 거른 결과면 거름을 바꾸도록 안내한다. */
export function emptyRequestMessage({
  isAdmin,
  status,
  renterId,
  department,
}: {
  isAdmin: boolean;
  status: RequestStatus | undefined;
  renterId: string | undefined;
  department: string | undefined;
}): string {
  if (renterId && department) {
    return "이 대상자·부서의 신청이 없습니다. 대상자, 부서, 상태를 바꿔 보세요.";
  }
  if (renterId) return "이 대상자의 신청이 없습니다. 대상자나 상태를 바꿔 보세요.";
  if (department) return "이 부서의 신청이 없습니다. 부서나 상태를 바꿔 보세요.";
  if (status) return "이 상태의 신청이 없습니다. 다른 상태를 골라 보세요.";
  return isAdmin ? "아직 접수된 신청이 없습니다." : "아직 신청한 장비가 없습니다.";
}
