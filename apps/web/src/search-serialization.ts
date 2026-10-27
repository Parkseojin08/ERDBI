// 주소 검색 값의 직렬화. 라우터 기본 방식(값을 JSON으로 읽고 쓴다)을 그대로 쓰되,
// 장비 목록의 분류 거름(categoryId)과 신청 목록의 부서 거름(department)만 따옴표 없이 글자 그대로 읽고 쓴다.
// 기본 방식이면 문자열 "3"이 ?categoryId=%223%22로 쓰이고, ?categoryId=3은 숫자 3으로 읽혀
// 큰 식별자(BIGINT)는 자릿수를 잃는다. 부서도 "123"·"true"·"null"처럼 JSON으로 읽히는 이름이면
// 기본 방식이 따옴표를 붙이고, 따옴표 없는 주소는 숫자·불리언으로 읽는다.
// categoryId는 장비 목록, department는 신청 목록 라우트만 쓰므로 다른 라우트의 주소는 그대로다.

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";
import { parseCategoryFilter } from "./features/equipment/category-filter.ts";

const CATEGORY_KEY = "categoryId";
const DEPARTMENT_KEY = "department";

/** 주소 검색 문자열을 값으로 읽는다. categoryId·department는 글자 그대로(문자열) 둔다. */
export function parseSearch(searchStr: string): Record<string, unknown> {
  const parsed: Record<string, unknown> = { ...defaultParseSearch(searchStr) };
  const params = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr);
  const category = params.get(CATEGORY_KEY);
  // 따옴표로 감싼 예전 주소(%223%22)는 기본 방식이 읽은 문자열을 그대로 쓴다.
  if (category !== null && !category.startsWith('"')) parsed[CATEGORY_KEY] = category;
  // 부서는 처음부터 따옴표 없이 쓰므로 예전 주소가 없다. 따옴표로 시작하는 이름도 글자 그대로 읽는다.
  const department = params.get(DEPARTMENT_KEY);
  if (department !== null) parsed[DEPARTMENT_KEY] = department;
  return parsed;
}

/** 값을 주소 검색 문자열로 쓴다. 형식이 맞는 categoryId와 비어 있지 않은 문자열 department는 따옴표 없이 쓴다. */
export function stringifySearch(search: Record<string, unknown>): string {
  const pairs: string[] = [];
  const raw = new Set<string>();
  const categoryId = search[CATEGORY_KEY];
  const category = typeof categoryId === "string" ? parseCategoryFilter(categoryId) : undefined;
  if (category !== undefined) {
    raw.add(CATEGORY_KEY);
    pairs.push(`${CATEGORY_KEY}=${encodeURIComponent(category)}`);
  }
  const department = search[DEPARTMENT_KEY];
  if (typeof department === "string" && department !== "") {
    raw.add(DEPARTMENT_KEY);
    pairs.push(`${DEPARTMENT_KEY}=${encodeURIComponent(department)}`);
  }
  if (pairs.length === 0) return defaultStringifySearch(search);
  // 나머지 값은 원래 순서대로 기본 방식으로 쓰고, 글자 그대로 쓰는 값은 뒤에 붙인다.
  const rest = Object.fromEntries(Object.entries(search).filter(([key]) => !raw.has(key)));
  const base = defaultStringifySearch(rest);
  const tail = pairs.join("&");
  return base === "" ? `?${tail}` : `${base}&${tail}`;
}
