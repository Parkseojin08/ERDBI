// 문자열 형식(정규식 원문). OpenAPI 명세의 pattern과 입력 검사가 같은 값을 한곳에서 쓴다.
// 지갑 주소·해시는 DB CHECK, packages/shared의 isLowercaseAddress·isLowercaseHash와 같은 형식이다.

/** 식별자(equipment.id·request.id·equipment_category.id, BIGINT)의 표기: 10진수 문자열. 범위는 parseRowId가 본다 */
export const ROW_ID_PATTERN = "^[1-9][0-9]{0,18}$";

/** 배지 식별자(uint256)의 표기: 10진수 문자열 */
export const BADGE_ID_PATTERN = "^[1-9][0-9]*$";

/** 소문자 지갑 주소 */
export const ADDRESS_PATTERN = "^0x[0-9a-f]{40}$";

/** 소문자 트랜잭션 해시 */
export const HASH_PATTERN = "^0x[0-9a-f]{64}$";

/** 소문자 UUID(하이픈 포함). 세션 식별자(user_session.id, refresh의 sid)와 사진 식별자(photo_id) */
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
