// 공통 메뉴(웹 앱 설계 5절). 관리자 메뉴는 GET /api/me의 관리자 여부로 보인다.
// 관리자 기능은 관리자 페이지 하나에 모았고(헤더 select로 내용을 고른다), 메뉴에는 그 링크 하나만 둔다.
// 메뉴는 표시일 뿐이고 권한 검사는 API가 요청마다 한다.

import type { MeResponse } from "../lib/api-schema.ts";

export interface MenuItem {
  label: string;
  /** 이동할 경로. 화면이 아직 없으면(뒤 단계에서 만든다) null이다. */
  to: "/" | "/requests" | "/profile" | "/admin" | null;
}

/** 가입한 사용자 모두에게 보이는 메뉴. */
const commonItems: MenuItem[] = [
  { label: "장비 목록", to: "/" },
  { label: "신청 목록", to: "/requests" },
  { label: "내 정보", to: "/profile" },
];

/** 관리자에게만 보이는 메뉴. */
const adminItems: MenuItem[] = [{ label: "관리자 페이지", to: "/admin" }];

export interface VisibleMenu {
  common: MenuItem[];
  admin: MenuItem[];
}

/** 로그인 상태에 따라 보일 메뉴. 가입 전에는 가입 외 기능이 없어 메뉴가 없다. */
export function visibleMenu(me: MeResponse | null | undefined): VisibleMenu {
  if (!me?.registered) return { common: [], admin: [] };
  return { common: commonItems, admin: me.isAdmin ? adminItems : [] };
}
