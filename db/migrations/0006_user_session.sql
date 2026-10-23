-- 0006: 기기(로그인)별 세션 (사용자 결정 2026-10-23: 여러 기기 동시 로그인 허용)
-- refresh token 해시를 users 1칸에서 세션 행으로 옮긴다. 로그인 1번 = 세션 행 1개다.
-- 로그아웃·재사용 감지는 그 세션 행만 지우고, 탈퇴는 그 사용자의 세션 행을 모두 지운다.
-- users의 기존 refresh 값은 옮기지 않고 버린다. 적용 뒤에는 모든 사용자가 다시 로그인한다.

CREATE TABLE user_session (
  id                   UUID PRIMARY KEY DEFAULT uuidv7(), /* 세션 식별자 (UUID v7), refresh token의 sid */
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, /* 세션 주인. 사용자 행이 지워지면 세션도 지운다 */
  refresh_token_hash   VARCHAR(64) NOT NULL /* 현재 refresh token의 SHA-256 해시 (소문자 16진수) */
                       CHECK (refresh_token_hash ~ '^[0-9a-f]{64}$'),
  expires_at           TIMESTAMPTZ NOT NULL, /* 유휴 만료. 회전마다 min(회전 시각 + REFRESH_TOKEN_TTL, absolute_expires_at) */
  absolute_expires_at  TIMESTAMPTZ NOT NULL, /* 절대 만료. 세션을 만든 때 + REFRESH_ABSOLUTE_TTL, 회전해도 바뀌지 않는다 */
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(), /* 세션을 만든 때 (로그인·가입) */
  last_used_at         TIMESTAMPTZ NOT NULL DEFAULT now(), /* 마지막 회전 시각 */
  CHECK (expires_at <= absolute_expires_at) /* 유휴 만료는 절대 만료를 넘지 않는다 */
);
CREATE INDEX user_session_user_id_idx ON user_session (user_id); /* 사용자의 세션 정리 (탈퇴, 만료 세션 삭제) */

ALTER TABLE users
  DROP COLUMN refresh_token_hash, /* 해시 CHECK와 해시·만료 짝 CHECK도 함께 지워진다 */
  DROP COLUMN refresh_expires_at;
