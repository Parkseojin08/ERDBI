-- 0004: 장비 분류와 회원 탈퇴 칼럼 (DB 테이블 목록 3.8, 2026-10-22 사용자 결정)
-- 기존 장비는 category_id가 NULL(미분류)이고, 기존 사용자는 is_user가 TRUE(사용 중)다.

CREATE TABLE equipment_category (
  id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, /* 분류 식별자 */
  name  VARCHAR(50) NOT NULL UNIQUE /* 분류 이름, 중복 금지 */
);

ALTER TABLE equipment
  ADD COLUMN category_id BIGINT REFERENCES equipment_category(id) ON DELETE RESTRICT; /* 분류, NULL이면 미분류. 사용 중 분류 삭제는 거부 */

ALTER TABLE users
  ADD COLUMN is_user BOOLEAN NOT NULL DEFAULT TRUE; /* 사용 여부. FALSE면 탈퇴 계정(로그인 외 API 차단, 같은 지갑 로그인으로 복구) */
