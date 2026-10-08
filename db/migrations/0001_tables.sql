CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT uuidv7(), /* 사용자 식별자 (UUID v7) */
  name            VARCHAR(50)  NOT NULL, /* 이름 */
  department      VARCHAR(100) NOT NULL, /* 부서 */
  contact         VARCHAR(100) NOT NULL, /* 연락처 */
  wallet_address  VARCHAR(42)  NOT NULL UNIQUE /* 지갑 주소, 로그인에 사용 */
                  CHECK (wallet_address ~ '^0x[0-9a-f]{40}$'),
  refresh_token_hash  VARCHAR(64) /* refresh token SHA-256 해시, NULL이면 로그아웃 상태 */
                      CHECK (refresh_token_hash ~ '^[0-9a-f]{64}$'),
  refresh_expires_at  TIMESTAMPTZ, /* refresh token 만료 */
  CHECK ((refresh_token_hash IS NULL) = (refresh_expires_at IS NULL)) /* 해시·만료는 함께 저장 */
);

CREATE TABLE equipment (
  id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, /* 장비 식별자, 온체인에 기록 */
  name   VARCHAR(100) NOT NULL, /* 장비명 */
  photo_id  UUID /* 장비 사진 1장의 R2 객체 식별자, 객체 키는 equipment/<photo_id> */
);

CREATE TABLE request (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, /* 신청 식별자, 온체인에 기록 */
  user_id       UUID   NOT NULL REFERENCES users(id), /* 신청자 */
  equipment_id  BIGINT NOT NULL REFERENCES equipment(id), /* 대상 장비 */
  reason        TEXT   NOT NULL /* 신청 사유 */
);

CREATE TYPE badge_status AS ENUM ('ISSUED', 'RENTED', 'RETURNED'); /* 수령 전 승인 / 대여 중 / 반납 */

CREATE TABLE badge (
  id                NUMERIC(78,0) PRIMARY KEY, /* 배지 식별자 */
  request_id        NUMERIC(78,0) NOT NULL, /* 신청 식별자 (외래 키 없음) */
  equipment_id      NUMERIC(78,0) NOT NULL, /* 장비 식별자 (외래 키 없음) */
  borrower_address  VARCHAR(42) NOT NULL /* 대여자 지갑 주소 */
                    CHECK (borrower_address ~ '^0x[0-9a-f]{40}$'),
  status            badge_status NOT NULL, /* 권한 상태 */
  issued_at         TIMESTAMPTZ, /* 발급 시각 (블록 시각) */
  received_at       TIMESTAMPTZ, /* 수령 시각 (블록 시각) */
  returned_at       TIMESTAMPTZ, /* 반납 시각 (블록 시각) */
  issuer_address    VARCHAR(42) /* 발급 주체 (관리자 지갑 주소) */
                    CHECK (issuer_address ~ '^0x[0-9a-f]{40}$')
);
CREATE INDEX badge_request_id_idx ON badge (request_id); /* 신청 상태 계산 */

CREATE TYPE badge_event_type AS ENUM ('ISSUED', 'RECEIVED', 'RETURNED'); /* 발급 / 수령 / 반납 */

CREATE TABLE badge_event (
  tx_hash         VARCHAR(66) NOT NULL /* 트랜잭션 해시 */
                  CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  log_index       INTEGER  NOT NULL, /* 블록 안 로그 위치 */
  event_type      badge_event_type NOT NULL, /* 이벤트 종류 */
  badge_id        NUMERIC(78,0) NOT NULL, /* 배지 식별자 (외래 키 없음) */
  signer_address  VARCHAR(42) NOT NULL /* 서명자 지갑 주소 */
                  CHECK (signer_address ~ '^0x[0-9a-f]{40}$'),
  block_number    BIGINT      NOT NULL, /* 블록 번호 */
  block_time      TIMESTAMPTZ NOT NULL, /* 블록 시각 */
  PRIMARY KEY (tx_hash, log_index) /* 중복 이벤트 방지 */
);
CREATE INDEX badge_event_badge_id_idx ON badge_event (badge_id); /* 배지 식별자로 이력 조회 */

CREATE TABLE sync_state (
  id                         SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1), /* 1행만 허용 */
  chain_id                   BIGINT   NOT NULL, /* 체인 ID */
  contract_address           VARCHAR(42) NOT NULL /* 컨트랙트 주소 */
                             CHECK (contract_address ~ '^0x[0-9a-f]{40}$'),
  checked_block_number       BIGINT, /* 확인 완료 블록 번호 (NULL이면 0번 블록부터 복구) */
  checked_block_hash         VARCHAR(66) /* 확인 완료 블록 해시 */
                             CHECK (checked_block_hash ~ '^0x[0-9a-f]{64}$'),
  last_applied_block_number  BIGINT, /* 마지막 반영 블록 번호, 이벤트 반영과 같은 트랜잭션에서 갱신 */
  last_applied_block_hash    VARCHAR(66) /* 마지막 반영 블록 해시 */
                             CHECK (last_applied_block_hash ~ '^0x[0-9a-f]{64}$'),
  run_token                  UUID NOT NULL, /* 실행 토큰 */
  CHECK ((checked_block_number IS NULL) = (checked_block_hash IS NULL)), /* 번호·해시는 함께 저장 */
  CHECK ((last_applied_block_number IS NULL) = (last_applied_block_hash IS NULL))
);
