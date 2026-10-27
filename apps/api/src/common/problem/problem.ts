// 오류 응답: RFC 9457 problem details(백엔드 API 설계 4절 규약).
// 본문은 application/problem+json이고, 표준 멤버(type·title·status·detail·instance)에
// 확장 멤버 code(오류 코드)와 errors(입력 검증 항목)를 더한다. 웹은 code로 분기한다.

/** 오류 코드 목록. 코드마다 HTTP 상태와 제목이 정해져 있다. */
export const PROBLEMS = {
  "validation-failed": { status: 400, title: "입력값이 올바르지 않다" },
  "malformed-request": { status: 400, title: "요청 형식이 올바르지 않다" },
  "siwe-message-invalid": { status: 400, title: "로그인 메시지가 올바르지 않다" },
  "siwe-domain-mismatch": { status: 400, title: "로그인 메시지의 도메인·URI가 웹 주소와 다르다" },
  "siwe-chain-mismatch": { status: 400, title: "로그인 메시지의 체인 ID가 다르다" },
  "nonce-invalid": { status: 401, title: "nonce가 없거나 이미 썼거나 만료됐다" },
  "signature-invalid": { status: 401, title: "서명이 메시지의 지갑 주소와 맞지 않는다" },
  unauthenticated: { status: 401, title: "로그인이 필요하다" },
  "refresh-token-invalid": {
    status: 401,
    title: "refresh token이 없거나 만료·재사용·로그아웃됐다. 다시 로그인한다",
  },
  "origin-not-allowed": { status: 403, title: "허용하지 않는 출처의 요청이다" },
  "not-registered": { status: 403, title: "가입을 마쳐야 쓸 수 있다" },
  "admin-required": { status: 403, title: "관리자만 쓸 수 있다" },
  "not-found": { status: 404, title: "대상을 찾을 수 없다" },
  "account-withdrawn": {
    status: 403,
    title: "탈퇴한 계정이다. 같은 지갑으로 다시 로그인하면 복구한다",
  },
  "admin-withdrawal-denied": { status: 403, title: "관리자 지갑은 탈퇴할 수 없다" },
  "already-registered": { status: 409, title: "이미 가입한 지갑이다" },
  "category-name-taken": { status: 409, title: "같은 이름의 장비 분류가 이미 있다" },
  "category-in-use": { status: 409, title: "장비가 쓰고 있는 분류는 삭제할 수 없다" },
  "equipment-unavailable": { status: 409, title: "대여 불가 장비라 신청할 수 없다" },
  "request-in-progress": {
    status: 409,
    title: "같은 장비에 진행 중인 신청이 있다. 반납이 끝난 뒤 다시 신청한다",
  },
  "request-already-issued": { status: 409, title: "이미 대여권이 발급된 신청이다" },
  "equipment-badge-active": { status: 409, title: "장비에 유효한 대여권이 있다" },
  "equipment-suspended": { status: 409, title: "사용 중지된 장비라 발급할 수 없다" },
  "payload-too-large": { status: 413, title: "요청 본문이 너무 크다" },
  "photo-too-large": { status: 413, title: "사진이 크기 상한을 넘는다" },
  "unsupported-media-type": { status: 415, title: "지원하지 않는 본문 형식이다" },
  "photo-type-unsupported": { status: 415, title: "사진은 JPEG·PNG·WebP만 쓸 수 있다" },
  "internal-error": { status: 500, title: "서버 오류" },
  "chain-unavailable": { status: 503, title: "노드 또는 컨트랙트를 읽을 수 없다" },
  "storage-unavailable": { status: 503, title: "사진 저장소를 읽거나 쓸 수 없다" },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemCode = keyof typeof PROBLEMS;

/** type 멤버의 접두사. 코드가 붙어 URI가 된다(예: urn:erbdi:problem:not-found). */
export const PROBLEM_TYPE_PREFIX = "urn:erbdi:problem:";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

/** 입력 검증에서 걸린 항목 하나 */
export interface ProblemFieldError {
  /** 요청 본문의 필드 이름 */
  readonly field: string;
  /** 사람이 읽는 설명 */
  readonly message: string;
}

export interface ProblemBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  /** 오류가 난 요청 경로 */
  readonly instance: string;
  readonly code: ProblemCode;
  readonly errors?: readonly ProblemFieldError[];
}

export interface ProblemOptions {
  readonly detail?: string;
  readonly errors?: readonly ProblemFieldError[];
}

/** 오류 코드를 지정해 던지는 예외. ProblemFilter가 problem details 응답으로 바꾼다. */
export class ProblemException extends Error {
  override readonly name = "ProblemException";
  readonly code: ProblemCode;
  readonly detail: string | undefined;
  readonly errors: readonly ProblemFieldError[] | undefined;

  constructor(code: ProblemCode, options: ProblemOptions = {}) {
    super(options.detail ?? PROBLEMS[code].title);
    this.code = code;
    this.detail = options.detail;
    this.errors = options.errors;
  }
}

export function buildProblem(
  code: ProblemCode,
  instance: string,
  options: ProblemOptions = {},
): ProblemBody {
  const { status, title } = PROBLEMS[code];
  return {
    type: `${PROBLEM_TYPE_PREFIX}${code}`,
    title,
    status,
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    instance,
    code,
    ...(options.errors === undefined ? {} : { errors: options.errors }),
  };
}

/** 프레임워크가 던진 HTTP 오류(없는 경로, 깨진 JSON 등)의 상태 코드에 맞는 오류 코드. */
export function problemCodeForStatus(status: number): ProblemCode {
  switch (status) {
    case 404:
      return "not-found";
    case 413:
      return "payload-too-large";
    case 415:
      return "unsupported-media-type";
    default:
      return status >= 400 && status < 500 ? "malformed-request" : "internal-error";
  }
}
