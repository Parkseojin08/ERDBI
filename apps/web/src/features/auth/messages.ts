// 로그인 흐름의 안내 문구.

import { describeError } from "../../lib/error-messages.ts";
import { signBlockMessages } from "../../wallet/sign-guard.ts";
import type { SignInResult } from "./sign-in.ts";

export const SIGN_REJECTED_MESSAGE =
  "지갑에서 서명을 거부했습니다. 로그인 상태는 바뀌지 않았습니다. 다시 시도할 수 있습니다.";

/** 서명 로그인 결과를 안내 문구로 바꾼다. 성공이면 null이다. */
export function signInResultMessage(result: SignInResult): string | null {
  if (result.kind === "ok") return null;
  if (result.kind === "rejected") return SIGN_REJECTED_MESSAGE;
  if (result.kind === "blocked") return signBlockMessages[result.reason];
  return `로그인에 실패했습니다. ${describeError(result.error)}`;
}
