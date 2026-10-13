// 앱의 로그인 상태(TanStack Query의 내 정보)를 다루는 연결 지점.

import { api } from "../../lib/api-client.ts";
import { queryClient } from "../../lib/query-client.ts";
import { type LogOutResult, logOut } from "./logout.ts";
import { ME_QUERY_KEY } from "./me.ts";

/** 웹이 가진 로그인 상태를 비운다. 화면은 로그인 화면으로 돌아간다. */
export function clearSession(): void {
  queryClient.setQueryData(ME_QUERY_KEY, null);
}

/** 로그아웃한다. */
export function logOutSession(): Promise<LogOutResult> {
  return logOut({ api, clearSession });
}
