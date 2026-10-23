-- 0007: 연락처 형식 (사용자 요청 2026-10-23: 하이픈을 넣은 국내 전화번호만 저장한다)
-- 예: 010-1234-5678, 011-123-4567, 02-123-4567, 031-1234-5678
-- 정규식은 @erbdi/shared의 CONTACT_PATTERN_SOURCE와 같은 문자열이다(API 검증·OpenAPI pattern·웹 사전 검사).
-- 숫자는 [0-9]로 쓴다. PostgreSQL의 \d는 로캘에 따라 ASCII 밖의 숫자도 받을 수 있다.
--
-- 기존 행 검사: CHECK를 더하면 기존 행 전체를 검사하고, 맞지 않는 행이 하나라도 있으면 23514로 실패한다.
-- 실패 원인을 알기 쉽게 먼저 맞지 않는 행 수를 세어 안내와 함께 멈춘다(트랜잭션째 롤백된다).
-- 그 경우 해당 행의 연락처를 형식에 맞게 고친 뒤 다시 적용한다.

DO $$
DECLARE
  v_invalid BIGINT;
BEGIN
  SELECT count(*) INTO v_invalid FROM users
   WHERE contact !~ '^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$';
  IF v_invalid > 0 THEN
    RAISE EXCEPTION '0007: 형식에 맞지 않는 연락처가 있는 users 행이 % 개 있다', v_invalid
      USING ERRCODE = 'check_violation',
            HINT = 'SELECT id, contact FROM users WHERE contact !~ ''^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$''; 로 찾아 010-1234-5678 형식으로 고친 뒤 다시 적용한다.';
  END IF;
END;
$$;

ALTER TABLE users
  ADD CONSTRAINT users_contact_format_check
  CHECK (contact ~ '^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$'); /* 하이픈을 넣은 국내 전화번호 */
