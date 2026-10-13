// 목록의 쪽 번호(1부터) 처리. 쪽 크기는 웹이 정하고 API가 최대 100으로 제한한다.

/** 목록 한 쪽의 행 수. */
export const PAGE_SIZE = 20;

/** 검색 파라미터의 쪽 번호를 읽는다. 양의 정수가 아니면 1이다. */
export function parsePage(value: unknown): number {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^[1-9][0-9]{0,6}$/.test(text)) return 1;
  return Number(text);
}

/** 전체 행 수와 쪽 크기로 마지막 쪽 번호를 구한다. 행이 없어도 1이다. */
export function lastPage(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}
