// 장비 목록의 검색 파라미터(?q=&page=). 주소에 담겨 새로고침·뒤로 가기에도 유지된다.

import { equipmentNameMaxLength } from "../../lib/api-schema.ts";
import { parsePage } from "../../lib/pagination.ts";

export interface EquipmentSearch {
  q?: string;
  page?: number;
}

/** 라우터가 넘긴 값을 검사해 받아들인다. 쪽 번호 1과 빈 검색어는 생략한다. */
export function parseEquipmentSearch(raw: Record<string, unknown>): EquipmentSearch {
  const result: EquipmentSearch = {};
  if (typeof raw.q === "string") {
    const q = raw.q.trim().slice(0, equipmentNameMaxLength);
    if (q !== "") result.q = q;
  }
  const page = parsePage(raw.page);
  if (page > 1) result.page = page;
  return result;
}
