// 로그인 흐름의 안내 문구.

import { describeError } from "../../lib/error-messages.ts";
import { signBlockMessages } from "../../wallet/sign-guard.ts";
import type { AccountSwitchOutcome } from "./account-guard.ts";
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

export const ACCOUNT_SWITCHING_MESSAGE =
  "지갑 계정이 바뀌어 로그아웃했습니다. 새 계정으로 다시 로그인합니다. 지갑에서 서명 요청을 확인하세요.";

/** 지갑 계정이 바뀌어 로그아웃·재로그인한 결과의 안내 문구. */
export function accountSwitchMessage(outcome: AccountSwitchOutcome): string {
  if (outcome.logout.kind === "failed") {
    return `지갑 계정이 바뀌었지만 로그아웃하지 못했습니다. ${outcome.logout.message}`;
  }
  if (outcome.signIn?.kind === "ok") {
    return `지갑 계정이 바뀌어 로그아웃한 뒤 새 계정(${outcome.address})으로 다시 로그인했습니다.`;
  }
  const reason = outcome.signIn ? signInResultMessage(outcome.signIn) : null;
  return `지갑 계정이 바뀌어 로그아웃했습니다. ${reason ?? ""}`.trim();
}

/** 탈퇴 상태 응답(account-withdrawn)을 받아 로그아웃 상태로 돌렸을 때의 안내. */
export const ACCOUNT_WITHDRAWN_MESSAGE =
  "탈퇴한 계정이라 로그아웃했습니다. 같은 지갑으로 다시 로그인하면 계정이 복구됩니다.";

/** 회원 탈퇴를 마쳤을 때의 안내. */
export const WITHDRAW_DONE_MESSAGE =
  "회원 탈퇴를 마쳤습니다. 같은 지갑으로 다시 로그인하면 계정이 복구됩니다.";
