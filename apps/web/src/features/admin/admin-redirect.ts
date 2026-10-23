// 예전 관리자 통합 페이지 주소(/admin, /admin?section=...)를 새 화면 주소로 바꾼다(하위 호환).
// 관리자 기능은 사이드바 메뉴 세 항목으로 나뉘었다(2026-10-23). 모르는 값과 기본값은 장비 분류 관리다.

export type AdminPath = "/admin/categories" | "/equipment/new" | "/statistics";

const legacySections: Record<string, AdminPath> = {
  categories: "/admin/categories",
  equipment: "/equipment/new",
  statistics: "/statistics",
};

/** /admin의 검색 조건(section)으로 옮겨 갈 화면 주소를 정한다. */
export function adminLegacyTarget(search: Record<string, unknown>): AdminPath {
  const section = search.section;
  if (typeof section === "string" && Object.hasOwn(legacySections, section)) {
    return legacySections[section] ?? "/admin/categories";
  }
  return "/admin/categories";
}
