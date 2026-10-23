import { describe, expect, test } from "vitest";
import {
  ALL_CATEGORIES,
  categoryFilterOptions,
  emptyEquipmentMessage,
  parseCategoryFilter,
  searchWithCategory,
  UNCATEGORIZED_FILTER,
} from "./category-filter.ts";
import { parseEquipmentSearch } from "./search.ts";

const categories = [
  { id: "3", name: "카메라" },
  { id: "1", name: "노트북" },
  { id: "2", name: "Audio" },
  { id: "10", name: "삼각대" },
];

describe("분류 select 옵션", () => {
  test("전체(값 없음), 분류 이름순(한국어 정렬: 한글 다음 로마자), 미분류(none) 순서다", () => {
    expect(categoryFilterOptions(categories, undefined)).toEqual([
      { value: ALL_CATEGORIES, label: "전체" },
      { value: "1", label: "노트북" },
      { value: "10", label: "삼각대" },
      { value: "3", label: "카메라" },
      { value: "2", label: "Audio" },
      { value: UNCATEGORIZED_FILTER, label: "미분류" },
    ]);
  });

  test("분류가 없으면 전체와 미분류만 있다", () => {
    expect(categoryFilterOptions([], undefined).map((option) => option.label)).toEqual([
      "전체",
      "미분류",
    ]);
  });

  test("분류 목록을 받지 못하면(불러오는 중·실패) 전체만 둔다", () => {
    expect(categoryFilterOptions(undefined, undefined)).toEqual([
      { value: ALL_CATEGORIES, label: "전체" },
    ]);
  });

  test("주소로 고른 값이 옵션에 없으면 그 값을 옵션으로 더한다", () => {
    expect(categoryFilterOptions(undefined, "3")).toEqual([
      { value: ALL_CATEGORIES, label: "전체" },
      { value: "3", label: "선택한 분류" },
    ]);
    expect(categoryFilterOptions(undefined, "none")[1]).toEqual({ value: "none", label: "미분류" });
    expect(categoryFilterOptions(categories, "99")[1]).toEqual({
      value: "99",
      label: "목록에 없는 분류",
    });
    expect(categoryFilterOptions(categories, "3")).toHaveLength(6);
  });
});

describe("분류 거름 주소 값", () => {
  test("분류 식별자와 none만 받고 나머지는 전체(생략)다", () => {
    expect(parseCategoryFilter("3")).toBe("3");
    expect(parseCategoryFilter(3)).toBe("3");
    expect(parseCategoryFilter(" none ")).toBe("none");
    for (const bad of ["", "0", "01", "-1", "1.5", "abc", "NONE", 1.5, null, undefined, {}]) {
      expect(parseCategoryFilter(bad)).toBeUndefined();
    }
    // 큰 수는 JSON 해석에서 자릿수를 잃으므로 받지 않는다.
    expect(parseCategoryFilter(2 ** 60)).toBeUndefined();
  });

  test("검색 파라미터는 분류를 검색어·쪽 번호와 함께 유지한다", () => {
    expect(parseEquipmentSearch({ q: "노트북", categoryId: "3", page: "2" })).toEqual({
      q: "노트북",
      categoryId: "3",
      page: 2,
    });
    expect(parseEquipmentSearch({ categoryId: "none" })).toEqual({ categoryId: "none" });
    expect(parseEquipmentSearch({ categoryId: "abc" })).toEqual({});
  });

  test("분류를 바꾸면 1쪽으로 돌아가고 검색어는 그대로 둔다", () => {
    expect(searchWithCategory({ q: "카메라", page: 3 }, "3")).toEqual({
      q: "카메라",
      categoryId: "3",
    });
    expect(searchWithCategory({ categoryId: "3", page: 2 }, UNCATEGORIZED_FILTER)).toEqual({
      categoryId: "none",
    });
    // 전체를 고르면 categoryId를 지운다.
    expect(searchWithCategory({ q: "a", categoryId: "3", page: 5 }, ALL_CATEGORIES)).toEqual({
      q: "a",
    });
  });
});

describe("빈 목록 안내", () => {
  test("분류로 거른 결과가 비면 분류 안내를 보인다", () => {
    expect(emptyEquipmentMessage({ q: "", categoryId: "3", isAdmin: false })).toBe(
      "이 분류에 등록된 장비가 없습니다. 분류를 전체로 바꾸면 모든 장비를 볼 수 있습니다.",
    );
    expect(emptyEquipmentMessage({ q: undefined, categoryId: "none", isAdmin: true })).toContain(
      "미분류 장비가 없습니다.",
    );
  });

  test("검색어와 분류를 함께 쓰면 둘 다 안내한다", () => {
    expect(emptyEquipmentMessage({ q: "캐논", categoryId: "3", isAdmin: false })).toBe(
      '이 분류에서 "캐논"에 맞는 장비가 없습니다. 분류를 전체로 바꾸거나 검색 해제를 눌러 보세요.',
    );
  });

  test("거름이 없으면 기존 안내 그대로다", () => {
    expect(emptyEquipmentMessage({ q: "캐논", categoryId: undefined, isAdmin: false })).toBe(
      '"캐논"에 맞는 장비가 없습니다. 다른 이름으로 검색하거나 검색 해제를 눌러 보세요.',
    );
    expect(emptyEquipmentMessage({ q: "", categoryId: undefined, isAdmin: true })).toContain(
      "장비 등록으로 첫 장비를 추가하세요.",
    );
    expect(emptyEquipmentMessage({ q: "", categoryId: undefined, isAdmin: false })).toContain(
      "관리자가 장비를 등록하면",
    );
  });
});
