// 오류를 화면 안내 문구로 바꾼다. API 오류는 code로 구분한다(명세의 오류 표).

import { ApiError, ApiUnreachableError } from "./api-client.ts";
import type { ErrorCode } from "./api-schema.ts";

const WEB_ADDRESS_HINT = "웹을 http://localhost:5173 주소로 열었는지 확인하세요.";

/** 사용 중지된 장비에 발급하려 할 때의 안내(관리자 화면). */
export const equipmentSuspendedMessage =
  "사용 중지된 장비라 발급할 수 없습니다. 장비 상세에서 사용을 재개한 뒤 다시 시도하세요.";

export const apiErrorMessages: Record<ErrorCode, string> = {
  "validation-failed": "입력값이 올바르지 않습니다.",
  "malformed-request": "요청 형식이 올바르지 않습니다.",
  "siwe-message-invalid": "로그인 메시지가 올바르지 않습니다. 다시 시도하세요.",
  "siwe-domain-mismatch": `로그인 메시지의 웹 주소가 API 설정과 다릅니다. ${WEB_ADDRESS_HINT}`,
  "siwe-chain-mismatch":
    "로그인 메시지의 체인이 다릅니다. 지갑 네트워크를 로컬 네트워크로 맞추세요.",
  "nonce-invalid": "로그인 요청이 만료됐거나 이미 쓰였습니다. 다시 시도하세요.",
  "signature-invalid": "서명이 지갑 주소와 맞지 않습니다. 다시 시도하세요.",
  unauthenticated: "로그인이 필요합니다. 다시 로그인하세요.",
  "refresh-token-invalid": "로그인이 만료됐습니다. 다시 로그인하세요.",
  "origin-not-allowed": `허용되지 않은 주소에서 보낸 요청입니다. ${WEB_ADDRESS_HINT}`,
  "not-registered": "가입을 마쳐야 쓸 수 있습니다.",
  "admin-required": "관리자만 쓸 수 있습니다.",
  "not-found": "대상을 찾을 수 없습니다.",
  "account-withdrawn": "탈퇴한 계정입니다. 같은 지갑으로 다시 로그인하면 계정이 복구됩니다.",
  "admin-withdrawal-denied": "관리자 지갑은 탈퇴할 수 없습니다.",
  "already-registered": "이미 가입한 지갑입니다.",
  "category-name-taken": "같은 이름의 분류가 이미 있습니다. 다른 이름을 쓰세요.",
  "category-in-use": "이 분류를 쓰는 장비가 있어 삭제할 수 없습니다. 장비의 분류를 먼저 바꾸세요.",
  "payload-too-large": "보낸 내용이 너무 큽니다.",
  "photo-too-large": "사진 파일이 너무 큽니다. 더 작은 파일을 고르세요.",
  "unsupported-media-type": "지원하지 않는 형식의 요청입니다.",
  "photo-type-unsupported": "사진은 JPEG, PNG, WebP 파일만 올릴 수 있습니다.",
  "storage-unavailable": "사진 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.",
  "equipment-unavailable": "지금 대여할 수 없는 장비라 신청할 수 없습니다.",
  // 임시 문구(타입 충족용). 화면 문구는 웹 담당이 정한다.
  "request-in-progress": "같은 장비에 진행 중인 신청이 있습니다.",
  "request-already-issued": "이미 대여권이 발급된 신청입니다.",
  "equipment-badge-active": "이 장비에는 이미 유효한 대여권이 있어 발급할 수 없습니다.",
  // 관리자 전용(발급 입력 조회). 대여자는 중지 장비를 equipment-unavailable로 받는다.
  "equipment-suspended": equipmentSuspendedMessage,
  "internal-error": "서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.",
  "chain-unavailable":
    "노드 또는 컨트랙트를 읽을 수 없습니다. 로컬 노드가 켜져 있고 컨트랙트가 배포됐는지 확인하세요.",
};

/**
 * 장비 사용 중지·재개의 오류 문구. equipment-badge-active는 발급 입력 조회와 같은 코드라
 * 공통 문구(발급 기준)를 쓰지 않고 중지 동작에 맞는 문구로 바꾼다.
 */
export function describeSuspendError(error: unknown): string {
  if (error instanceof ApiError && error.code === "equipment-badge-active") {
    return "대여권이 발급됐거나 대여 중인 장비는 사용 중지할 수 없습니다. 반납 확인을 마친 뒤 다시 시도하세요.";
  }
  return describeError(error);
}

/** 신청 상세에서 API가 not-found일 때의 확정 문구(개발 6단계 2.4). */
export const requestNotFoundMessage = "신청을 찾을 수 없습니다.";

/** 신청 상세의 오류 문구. not-found만 확정 문구를 그대로 쓰고 나머지는 기존 문구를 붙인다. */
export function describeRequestDetailError(error: unknown): string {
  if (error instanceof ApiError && error.code === "not-found") {
    return requestNotFoundMessage;
  }
  return `신청을 불러오지 못했습니다. ${describeError(error)}`;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) return apiErrorMessages[error.code];
  if (error instanceof ApiUnreachableError) {
    return "API에 연결할 수 없습니다. API 서버가 켜져 있는지 확인하세요.";
  }
  if (typeof error === "object" && error !== null && "shortMessage" in error) {
    return String(error.shortMessage);
  }
  return error instanceof Error ? error.message : String(error);
}
