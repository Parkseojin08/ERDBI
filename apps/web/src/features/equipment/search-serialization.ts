// 주소 검색 값의 직렬화. 라우터 기본 방식(값을 JSON으로 읽고 쓴다)을 그대로 쓰되,
// 장비 목록의 분류 거름(categoryId) 하나만 따옴표 없이 글자 그대로 읽고 쓴다.
// 기본 방식이면 문자열 "3"이 ?categoryId=%223%22로 쓰이고, ?categoryId=3은 숫자 3으로 읽혀
// 큰 식별자(BIGINT)는 자릿수를 잃는다. categoryId는 장비 목록 라우트만 쓰므로 다른 라우트의 주소는 그대로다.

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";
import { parseCategoryFilter } from "./category-filter.ts";

const CATEGORY_KEY = "categoryId";

/** 주소 검색 문자열을 값으로 읽는다. categoryId는 글자 그대로(문자열) 둔다. */
export function parseSearch(searchStr: string): Record<string, unknown> {
  const parsed: Record<string, unknown> = { ...defaultParseSearch(searchStr) };
  const raw = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr).get(
    CATEGORY_KEY,
  );
  // 따옴표로 감싼 예전 주소(%223%22)는 기본 방식이 읽은 문자열을 그대로 쓴다.
  if (raw !== null && !raw.startsWith('"')) parsed[CATEGORY_KEY] = raw;
  return parsed;
}

/** 값을 주소 검색 문자열로 쓴다. 형식이 맞는 categoryId는 따옴표 없이 쓴다. */
export function stringifySearch(search: Record<string, unknown>): string {
  const { [CATEGORY_KEY]: categoryId, ...rest } = search;
  const value = parseCategoryFilter(categoryId);
  if (value === undefined || typeof categoryId !== "string") {
    return defaultStringifySearch(search);
  }
  const base = defaultStringifySearch(rest);
  const pair = `${CATEGORY_KEY}=${encodeURIComponent(value)}`;
  return base === "" ? `?${pair}` : `${base}&${pair}`;
}
