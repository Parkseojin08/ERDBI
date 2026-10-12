// 지갑 주소·해시의 소문자 변환과 형식 검사.
// API·수집기·웹이 같은 규칙을 쓴다(DB 테이블 목록 2·4절: 소문자 0x, CHECK와 같은 형식).

const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/;
const HASH_PATTERN = /^0x[0-9a-f]{64}$/;

/** 소문자 지갑 주소(`0x` + 16진수 40자). */
export type LowercaseAddress = `0x${string}`;
/** 소문자 트랜잭션·블록 해시(`0x` + 16진수 64자). */
export type LowercaseHash = `0x${string}`;

/** 이미 소문자인 지갑 주소인지 검사한다(DB CHECK와 같은 형식). */
export function isLowercaseAddress(value: string): value is LowercaseAddress {
  return ADDRESS_PATTERN.test(value);
}

/** 이미 소문자인 해시인지 검사한다(DB CHECK와 같은 형식). */
export function isLowercaseHash(value: string): value is LowercaseHash {
  return HASH_PATTERN.test(value);
}

/**
 * 지갑 주소를 소문자로 바꾼다. 대소문자가 섞인 EIP-55 형식도 받는다.
 * 형식이 맞지 않으면 TypeError를 던진다.
 */
export function normalizeAddress(value: string): LowercaseAddress {
  const lower = value.toLowerCase();
  if (!isLowercaseAddress(lower)) {
    throw new TypeError(`지갑 주소 형식이 아니다: ${value}`);
  }
  return lower;
}

/**
 * 트랜잭션·블록 해시를 소문자로 바꾼다.
 * 형식이 맞지 않으면 TypeError를 던진다.
 */
export function normalizeHash(value: string): LowercaseHash {
  const lower = value.toLowerCase();
  if (!isLowercaseHash(lower)) {
    throw new TypeError(`해시 형식이 아니다: ${value}`);
  }
  return lower;
}
