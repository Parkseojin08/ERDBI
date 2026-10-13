// 로그아웃(POST /api/auth/logout). API가 refresh를 무효로 하고 두 쿠키를 지운다.
// 요청이 성공한 뒤에만 웹의 로그인 상태를 비운다. 실패하면 쿠키가 남아 있으므로 상태를 그대로 둔다.

import type { ApiClient } from "../../lib/api-client.ts";
import { describeError } from "../../lib/error-messages.ts";

export interface LogOutDeps {
  api: Pick<ApiClient, "logout">;
  /** 웹이 가진 로그인 상태를 비운다(내 정보 등). */
  clearSession: () => void;
}

export type LogOutResult = { kind: "ok" } | { kind: "failed"; message: string };

export async function logOut({ api, clearSession }: LogOutDeps): Promise<LogOutResult> {
  try {
    await api.logout();
  } catch (error) {
    return { kind: "failed", message: `로그아웃에 실패했습니다. ${describeError(error)}` };
  }
  clearSession();
  return { kind: "ok" };
}
