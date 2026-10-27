// 내 정보 수정(PATCH /api/me). 입력 검사 규칙은 가입과 같다(signup.ts). 지갑 주소는 바꾸지 않는다.

import { type ApiClient, ApiError } from "../../lib/api-client.ts";
import type { UserProfile } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";
import { type SignupErrors, type SignupField, validateSignup } from "./signup/signup.ts";

export type ProfileErrors = SignupErrors;

export type ProfileResult =
  | { kind: "ok"; profile: UserProfile }
  | { kind: "invalid"; errors: ProfileErrors }
  | { kind: "failed"; message: string };

const profileFields: readonly SignupField[] = ["name", "department", "contact"];

export async function saveProfile(
  api: Pick<ApiClient, "updateProfile">,
  input: Record<SignupField, string>,
): Promise<ProfileResult> {
  const validation = validateSignup(input);
  if (!validation.ok) return { kind: "invalid", errors: validation.errors };

  try {
    return { kind: "ok", profile: await api.updateProfile(validation.value) };
  } catch (error) {
    if (error instanceof ApiError && error.code === "validation-failed") {
      const errors: ProfileErrors = {};
      for (const item of error.problem.errors ?? []) {
        const field = profileFields.find((name) => name === item.field);
        if (field) errors[field] ??= item.message;
      }
      if (Object.keys(errors).length > 0) return { kind: "invalid", errors };
    }
    return { kind: "failed", message: `내 정보 저장에 실패했습니다. ${describeError(error)}` };
  }
}
