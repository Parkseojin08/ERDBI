// 가입 입력 검사와 가입 요청(POST /api/me).
// API와 같은 규칙이다: 앞뒤 공백을 없앤 뒤 1자 이상, 이름 50자·부서 100자·연락처 100자 이하.
// 연락처는 하이픈을 넣은 국내 전화번호다(정규식은 @erbdi/shared, API·DB CHECK와 같다).
// 최종 검사는 API가 하고, 여기서는 보내기 전에 미리 알려 준다.

import { CONTACT_EXAMPLE, isValidContact } from "@erbdi/shared";
import { type ApiClient, ApiError } from "../../../lib/api-client.ts";
import { type MeResponse, type SignupRequest, signupMaxLength } from "../../../lib/api-schema.ts";
import { describeError } from "../../../lib/error-messages.ts";

export const signupFields = ["name", "department", "contact"] as const;
export type SignupField = (typeof signupFields)[number];

export const signupLabels: Record<SignupField, string> = {
  name: "이름",
  department: "부서",
  contact: "연락처",
};

export type SignupErrors = Partial<Record<SignupField, string>>;

/** 연락처 형식이 틀렸을 때의 안내. */
export const contactFormatMessage = `연락처는 하이픈을 넣은 전화번호로 입력하세요. 예: ${CONTACT_EXAMPLE}, 02-123-4567`;

/** 입력란별 추가 속성. 연락처는 전화번호 키패드와 예시를 보인다. */
export const signupInputProps: Record<
  SignupField,
  { inputMode?: "tel"; placeholder?: string; autoComplete?: string }
> = {
  name: {},
  department: {},
  contact: { inputMode: "tel", placeholder: `예: ${CONTACT_EXAMPLE}`, autoComplete: "tel" },
};

export type SignupValidation =
  | { ok: true; value: SignupRequest }
  | { ok: false; errors: SignupErrors };

function isSignupField(value: string): value is SignupField {
  return signupFields.some((field) => field === value);
}

/** 글자 수. 이모지 같은 문자를 2로 세지 않도록 코드 포인트로 센다(DB VARCHAR와 같은 기준). */
function lengthOf(value: string): number {
  return Array.from(value).length;
}

/** 가입 입력을 검사한다. 통과하면 앞뒤 공백을 없앤 값을 돌려준다. */
export function validateSignup(input: Record<SignupField, string>): SignupValidation {
  const errors: SignupErrors = {};
  const value: SignupRequest = { name: "", department: "", contact: "" };
  for (const field of signupFields) {
    const trimmed = input[field].trim();
    value[field] = trimmed;
    if (trimmed === "") {
      errors[field] = `${signupLabels[field]}을(를) 입력하세요. 공백만으로는 가입할 수 없습니다.`;
    } else if (lengthOf(trimmed) > signupMaxLength[field]) {
      errors[field] =
        `${signupLabels[field]}은(는) ${signupMaxLength[field]}자까지 쓸 수 있습니다.`;
    } else if (field === "contact" && !isValidContact(trimmed)) {
      errors[field] = contactFormatMessage;
    }
  }
  return Object.keys(errors).length === 0 ? { ok: true, value } : { ok: false, errors };
}

export type SignupResult =
  | { kind: "ok"; me: MeResponse }
  /** 입력이 틀렸다(웹의 사전 검사 또는 API의 validation-failed). */
  | { kind: "invalid"; errors: SignupErrors }
  /** 이미 가입한 지갑이다. 내 정보를 다시 받으면 된다. */
  | { kind: "already-registered" }
  | { kind: "failed"; message: string };

/** 입력을 검사하고 가입을 요청한다. */
export async function signUp(
  api: Pick<ApiClient, "signup">,
  input: Record<SignupField, string>,
): Promise<SignupResult> {
  const validation = validateSignup(input);
  if (!validation.ok) return { kind: "invalid", errors: validation.errors };

  try {
    return { kind: "ok", me: await api.signup(validation.value) };
  } catch (error) {
    if (error instanceof ApiError && error.code === "already-registered") {
      return { kind: "already-registered" };
    }
    if (error instanceof ApiError && error.code === "validation-failed") {
      const errors: SignupErrors = {};
      for (const item of error.problem.errors ?? []) {
        if (isSignupField(item.field)) errors[item.field] ??= item.message;
      }
      if (Object.keys(errors).length > 0) return { kind: "invalid", errors };
    }
    return { kind: "failed", message: `가입에 실패했습니다. ${describeError(error)}` };
  }
}
