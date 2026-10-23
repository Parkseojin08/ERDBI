// 신청 목록의 대상자 select(관리자). 옵션은 GET /api/users의 가입 사용자 전체다.
// 탈퇴 계정은 API가 빼고, 이름 오름차순으로 준다. 쪽 크기 최대(100)로 끝까지 받는다.
// 대여자 화면에는 select를 두지 않고 renterId도 보내지 않는다(API도 대여자의 renterId는 무시한다).
// 부서 select(departments.ts)도 같은 사용자 목록으로 옵션을 만든다.

import type { ApiClient } from "../../lib/api-client.ts";
import type { RequestStatus, UserSummary } from "../../lib/api-schema.ts";

/** GET /api/users의 size 상한(명세 maximum). */
export const USER_PAGE_SIZE = 100;

/** 끝없이 받지 않도록 둔 쪽 수 상한(100 x 1000 = 10만 명). */
const MAX_USER_PAGES = 1000;

/** 대상자 select의 전체(ALL) 옵션 값. 이 값이면 renterId를 보내지 않는다. */
export const ALL_RENTERS = "";

/** 대상자 옵션 조회 키. */
export const RENTER_OPTIONS_QUERY_KEY = ["users", "all"] as const;

/** 가입 사용자를 모든 쪽에 걸쳐 받는다. */
export async function listAllUsers(api: Pick<ApiClient, "listUsers">): Promise<UserSummary[]> {
  const users: UserSummary[] = [];
  for (let page = 1; page <= MAX_USER_PAGES; page++) {
    const result = await api.listUsers({ page, size: USER_PAGE_SIZE });
    users.push(...result.items);
    if (result.items.length === 0 || page * USER_PAGE_SIZE >= result.total) break;
  }
  return users;
}

/** 옵션 글자. 같은 이름이 있을 수 있어 부서를 함께 적는다. */
export function renterOptionLabel(user: UserSummary): string {
  return `${user.name} (${user.department})`;
}

export interface RequestListInput {
  isAdmin: boolean;
  status?: RequestStatus;
  renterId?: string;
  department?: string;
  page: number;
  size: number;
}

/** GET /api/requests의 쿼리. renterId·department는 관리자일 때만 넣는다. */
export function requestListQuery({
  isAdmin,
  status,
  renterId,
  department,
  page,
  size,
}: RequestListInput): {
  status?: RequestStatus;
  renterId?: string;
  department?: string;
  page: number;
  size: number;
} {
  return {
    ...(status ? { status } : {}),
    ...(isAdmin && renterId ? { renterId } : {}),
    ...(isAdmin && department ? { department } : {}),
    page,
    size,
  };
}

/**
 * 고른 대상자가 옵션에 없을 때(주소로 들어왔는데 탈퇴했거나 목록이 아직 없을 때) 보일 옵션.
 * select 값이 옵션 밖으로 나가지 않게 한다. 없으면 null이다.
 */
export function missingRenterOption(
  renterId: string | undefined,
  users: readonly UserSummary[] | undefined,
): { value: string; label: string } | null {
  if (!renterId) return null;
  if (users?.some((user) => user.id === renterId)) return null;
  return { value: renterId, label: users ? "목록에 없는 대상자" : "선택한 대상자" };
}
