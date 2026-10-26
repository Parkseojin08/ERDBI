// 목록 나누기(백엔드 API 설계 4절): 페이지 번호 + 크기. 페이지 번호는 1부터다.
import { ROW_ID_PATTERN } from "./patterns.ts";

export interface PageRequest {
  /** 페이지 번호(1부터) */
  readonly page: number;
  /** 한 페이지의 행 수 */
  readonly size: number;
}

export interface PageWindow {
  readonly limit: number;
  readonly offset: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** 조건에 맞는 전체 행 수 */
  readonly total: number;
  readonly page: number;
  readonly size: number;
}

/** 페이지 번호·크기를 SQL의 LIMIT·OFFSET으로 바꾼다. 둘 다 1 이상의 정수여야 한다. */
export function toPageWindow({ page, size }: PageRequest): PageWindow {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1) {
    throw new RangeError("page와 size는 1 이상의 정수여야 한다");
  }
  return { limit: size, offset: (page - 1) * size };
}

/** PostgreSQL BIGINT 최댓값 */
const BIGINT_MAX = 9_223_372_036_854_775_807n;

const ROW_ID_REGEX = new RegExp(ROW_ID_PATTERN);

/**
 * 경로·본문으로 받은 식별자(equipment.id·request.id, BIGINT 자동 증가)를 확인한다.
 * 컨트랙트가 돌려준 식별자(uint256)를 DB에서 찾을 때도 쓴다(BIGINT 범위 밖이면 조회 오류가 난다).
 * 1 이상 BIGINT 범위의 10진수 문자열이면 그대로, 아니면 null(그런 행은 있을 수 없다).
 */
export function parseRowId(value: string): string | null {
  if (!ROW_ID_REGEX.test(value) || BigInt(value) > BIGINT_MAX) {
    return null;
  }
  return value;
}

/** LIKE 패턴에서 뜻이 있는 문자(% _ \)를 글자 그대로 찾도록 바꾼다. ESCAPE '\'와 함께 쓴다. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
