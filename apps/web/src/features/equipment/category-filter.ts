// 장비 목록의 분류 거름(?categoryId=). 값은 분류 식별자 또는 none(미분류)이고, 없으면 전체다.
// 옵션은 "전체"(값 없음), GET /api/equipment-categories의 분류(이름순), "미분류"(none) 순서다.
// 분류를 바꾸면 1쪽으로 돌아가고 검색어는 그대로 둔다.

import { UNCATEGORIZED_LABEL } from "@/features/categories/categories.ts";
import { type EquipmentCategory, equipmentCategoryFilterPattern } from "@/lib/api-schema.ts";
import type { EquipmentSearch } from "./search.ts";

/** 미분류 장비만 거르는 값(API의 categoryId=none). */
export const UNCATEGORIZED_FILTER = "none";

/** "전체" 옵션의 select 값. 이 값이면 categoryId를 보내지 않는다. */
export const ALL_CATEGORIES = "";

/** API와 같은 형식(명세의 pattern): 분류 식별자(10진수, 0으로 시작하지 않음) 또는 none. */
const categoryFilterPattern = new RegExp(equipmentCategoryFilterPattern);

/** 주소의 categoryId를 읽는다. 형식이 아니면 undefined(전체)다. */
export function parseCategoryFilter(value: unknown): string | undefined {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== "string") return undefined;
  const trimmed = text.trim();
  return categoryFilterPattern.test(trimmed) ? trimmed : undefined;
}

export interface CategoryFilterOption {
  value: string;
  label: string;
}

/**
 * select 옵션. 분류 목록이 없으면(불러오는 중·실패) "전체"만 두고, 주소로 고른 값이 옵션에 없으면
 * 그 값을 보일 옵션을 더해 select 값이 옵션 밖으로 나가지 않게 한다.
 */
export function categoryFilterOptions(
  categories: readonly EquipmentCategory[] | undefined,
  selected: string | undefined,
): CategoryFilterOption[] {
  const all = { value: ALL_CATEGORIES, label: "전체" };
  if (categories === undefined) {
    return selected === undefined
      ? [all]
      : [all, { value: selected, label: selectedLabel(selected) }];
  }
  const sorted = categories
    .toSorted((a, b) => a.name.localeCompare(b.name, "ko") || Number(BigInt(a.id) - BigInt(b.id)))
    .map((category) => ({ value: category.id, label: category.name }));
  const options = [all, ...sorted, { value: UNCATEGORIZED_FILTER, label: UNCATEGORIZED_LABEL }];
  if (selected !== undefined && !options.some((option) => option.value === selected)) {
    options.splice(1, 0, { value: selected, label: "목록에 없는 분류" });
  }
  return options;
}

function selectedLabel(selected: string): string {
  return selected === UNCATEGORIZED_FILTER ? UNCATEGORIZED_LABEL : "선택한 분류";
}

/** 분류를 고른 뒤의 검색 값. 검색어는 그대로 두고 쪽 번호는 지운다(1쪽). */
export function searchWithCategory(prev: EquipmentSearch, value: string): EquipmentSearch {
  const categoryId = parseCategoryFilter(value);
  return {
    ...(prev.q === undefined ? {} : { q: prev.q }),
    ...(categoryId === undefined ? {} : { categoryId }),
  };
}

/** 목록이 비었을 때의 안내 문구. 검색어·분류로 거른 결과면 거름을 바꾸도록 안내한다. */
export function emptyEquipmentMessage({
  q,
  categoryId,
  isAdmin,
}: {
  q: string | undefined;
  categoryId: string | undefined;
  isAdmin: boolean;
}): string {
  if (q !== undefined && q !== "") {
    return categoryId === undefined
      ? `"${q}"에 맞는 장비가 없습니다. 다른 이름으로 검색하거나 검색 해제를 눌러 보세요.`
      : `이 분류에서 "${q}"에 맞는 장비가 없습니다. 분류를 전체로 바꾸거나 검색 해제를 눌러 보세요.`;
  }
  if (categoryId !== undefined) {
    return categoryId === UNCATEGORIZED_FILTER
      ? "미분류 장비가 없습니다. 분류를 전체로 바꾸면 모든 장비를 볼 수 있습니다."
      : "이 분류에 등록된 장비가 없습니다. 분류를 전체로 바꾸면 모든 장비를 볼 수 있습니다.";
  }
  return isAdmin
    ? "아직 등록된 장비가 없습니다. 장비 등록으로 첫 장비를 추가하세요."
    : "아직 등록된 장비가 없습니다. 관리자가 장비를 등록하면 여기에 나타납니다.";
}
