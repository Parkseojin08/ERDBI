// 관리자 페이지의 표시 선택(헤더 select). 주소(?section=)에 담아 새로고침에도 유지된다.
// 첫 항목이 기본이다. 모르는 값은 기본 항목으로 본다.

export const adminSections = ["categories", "equipment", "statistics"] as const;
export type AdminSection = (typeof adminSections)[number];

export const adminSectionLabels: Record<AdminSection, string> = {
  categories: "장비 분류 관리",
  equipment: "장비 등록",
  statistics: "통계",
};

export const defaultAdminSection: AdminSection = "categories";

export interface AdminSearch {
  section?: AdminSection;
}

function isAdminSection(value: unknown): value is AdminSection {
  return adminSections.some((section) => section === value);
}

/** 기본 항목이면 주소에서 생략한다. */
export function parseAdminSearch(raw: Record<string, unknown>): AdminSearch {
  if (isAdminSection(raw.section) && raw.section !== defaultAdminSection) {
    return { section: raw.section };
  }
  return {};
}
