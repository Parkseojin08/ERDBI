// 로그인 상태. 토큰은 HttpOnly 쿠키라 웹이 읽지 못하므로 GET /api/me로 확인한다.
// 값이 null이면 로그인하지 않은 상태다.

import { queryOptions, useQuery } from "@tanstack/react-query";
import { type ApiClient, ApiError, api } from "../../lib/api-client.ts";
import type { MeResponse } from "../../lib/api-schema.ts";

export const ME_QUERY_KEY = ["me"] as const;

/**
 * 내 정보를 받는다. 로그인이 없거나 갱신까지 실패했으면 null이다.
 * 탈퇴한 계정(account-withdrawn)도 로그아웃 상태(null)로 본다. 같은 지갑으로 다시 로그인하면 API가 복구한다.
 * 그 밖의 오류는 던진다.
 */
export async function fetchMe(client: Pick<ApiClient, "me">): Promise<MeResponse | null> {
  try {
    return await client.me();
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "unauthenticated" ||
        error.code === "refresh-token-invalid" ||
        error.code === "account-withdrawn")
    ) {
      return null;
    }
    throw error;
  }
}

export const meQueryOptions = queryOptions({
  queryKey: ME_QUERY_KEY,
  queryFn: () => fetchMe(api),
  retry: false,
});

export function useMe() {
  return useQuery(meQueryOptions);
}
