// 연락처 형식(사용자 요청 2026-10-23): 하이픈을 넣은 국내 전화번호.
// API 입력 검증, OpenAPI 명세의 pattern, 웹 사전 검사가 이 값을 쓴다.
// DB CHECK(db/migrations/0007_users_contact_format.sql)도 같은 정규식이다(같은지는 테스트가 확인한다).
// 숫자는 `\d` 대신 `[0-9]`로 쓴다. PostgreSQL의 `\d`는 로캘에 따라 ASCII 밖의 숫자도 받을 수 있어서다.

/** 연락처 정규식 원문(OpenAPI pattern, DB CHECK와 같은 문자열). */
export const CONTACT_PATTERN_SOURCE = "^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$";

/** 연락처 정규식. 앞뒤 공백을 없앤 값에 쓴다. */
export const CONTACT_PATTERN = new RegExp(CONTACT_PATTERN_SOURCE);

/** 안내 문구에 넣는 연락처 예시. */
export const CONTACT_EXAMPLE = "010-1234-5678";

/** 앞뒤 공백을 없앤 연락처가 형식에 맞는지 검사한다. */
export function isValidContact(value: string): boolean {
  return CONTACT_PATTERN.test(value);
}
