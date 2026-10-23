// 공통 메뉴(웹 앱 설계 5절). 관리자 메뉴는 GET /api/me의 관리자 여부로 보인다.
// 관리자 기능은 관리자 페이지 하나에 모았고(헤더 select로 내용을 고른다), 메뉴에는 그 링크 하나만 둔다.
// 메뉴는 표시일 뿐이고 권한 검사는 API가 요청마다 한다.
// 메뉴는 화면 왼쪽 사이드바(좁은 화면에서는 서랍)에 그린다(root-layout.tsx).

import type { MeResponse } from "../lib/api-schema.ts";

/** 메뉴 항목 앞에 그리는 아이콘 이름. 모양은 menu-icon.tsx가 정한다. */
export type MenuIconName = "equipment" | "requests" | "profile" | "admin";

export type MenuPath = "/" | "/requests" | "/profile" | "/admin";

export interface MenuItem {
  label: string;
  /** 이동할 경로. 화면이 아직 없으면(뒤 단계에서 만든다) null이다. */
  to: MenuPath | null;
  icon: MenuIconName;
}

/** 가입한 사용자 모두에게 보이는 메뉴. */
const commonItems: MenuItem[] = [
  { label: "장비 목록", to: "/", icon: "equipment" },
  { label: "신청 목록", to: "/requests", icon: "requests" },
  { label: "내 정보", to: "/profile", icon: "profile" },
];

/** 관리자에게만 보이는 메뉴. */
const adminItems: MenuItem[] = [{ label: "관리자 페이지", to: "/admin", icon: "admin" }];

export interface VisibleMenu {
  common: MenuItem[];
  admin: MenuItem[];
}

/** 로그인 상태에 따라 보일 메뉴. 가입 전에는 가입 외 기능이 없어 메뉴가 없다. */
export function visibleMenu(me: MeResponse | null | undefined): VisibleMenu {
  if (!me?.registered) return { common: [], admin: [] };
  return { common: commonItems, admin: me.isAdmin ? adminItems : [] };
}

/** 메뉴가 하나라도 있는지. 없으면 좁은 화면의 메뉴 버튼을 그리지 않는다. */
export function hasMenu(menu: VisibleMenu): boolean {
  return menu.common.length > 0 || menu.admin.length > 0;
}

/**
 * 메뉴 항목이 지금 화면과 어떤 관계인지.
 * - "page": 그 항목의 화면 자체다(aria-current="page").
 * - "section": 그 항목 아래 화면이다(예: 신청 목록 → 신청 상세). aria-current="true"로 알린다.
 * - null: 관계없다.
 * 장비 상세·수정·신청(/equipment/...)은 장비 목록 아래로 본다.
 */
export function menuItemCurrent(pathname: string, to: MenuPath | null): "page" | "section" | null {
  if (to === null) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === to) return "page";
  if (to === "/") return path.startsWith("/equipment/") ? "section" : null;
  return path.startsWith(`${to}/`) ? "section" : null;
}
