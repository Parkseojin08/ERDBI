// 회원 탈퇴(POST /api/me/withdraw). 계정을 비활성화하고 API가 쿠키를 지운다.
// 성공한 뒤에만 웹의 로그인 상태를 비운다. 관리자 지갑은 API가 거부한다(admin-withdrawal-denied).

import type { ApiClient } from "../../lib/api-client.ts";
import { describeError } from "../../lib/error-messages.ts";

export interface WithdrawDeps {
  api: Pick<ApiClient, "withdraw">;
  /** 웹이 가진 로그인 상태를 비운다(보관 해시 포함). */
  clearSession: () => void;
}

export type WithdrawResult = { kind: "ok" } | { kind: "failed"; message: string };

export async function withdraw({ api, clearSession }: WithdrawDeps): Promise<WithdrawResult> {
  try {
    await api.withdraw();
  } catch (error) {
    return { kind: "failed", message: `회원 탈퇴에 실패했습니다. ${describeError(error)}` };
  }
  clearSession();
  return { kind: "ok" };
}
