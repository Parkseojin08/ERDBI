-- DB 테이블 목록(Notion) 5절 확인 항목 재실행 스크립트.
-- 마이그레이션(0001·0002·0004·0005·0006·0007)을 적용한 빈 DB에서 실행한다. 각 항목의 기대 결과(SQLSTATE 등)를 판정해
-- PASS/FAIL을 NOTICE로 출력하고, FAIL이 하나라도 있으면 마지막에 예외를 낸다.
-- 모든 작업은 한 트랜잭션 안에서 하고 끝에서 ROLLBACK하므로 데이터·임시 객체를 남기지 않는다.
-- 실행: npm run db:check  또는  psql -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -f db/checks/table-list-checks.sql

BEGIN;

CREATE TEMP TABLE check_result (
  no        INTEGER GENERATED ALWAYS AS IDENTITY,
  item      TEXT    NOT NULL,
  expected  TEXT    NOT NULL,
  actual    TEXT    NOT NULL,
  pass      BOOLEAN NOT NULL
) ON COMMIT DROP;

-- 결과 기록
CREATE FUNCTION pg_temp.record(p_item TEXT, p_expected TEXT, p_actual TEXT) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_pass BOOLEAN := p_expected = p_actual;
BEGIN
  INSERT INTO check_result (item, expected, actual, pass) VALUES (p_item, p_expected, p_actual, v_pass);
  RAISE NOTICE '% | % | 기대: % | 결과: %', CASE WHEN v_pass THEN 'PASS' ELSE 'FAIL' END,
    p_item, p_expected, p_actual;
END;
$$;

-- 문장을 실행하고 결과를 '저장' 또는 '거부 (SQLSTATE)'로 돌려준다. 거부되면 그 문장만 되돌린다.
CREATE FUNCTION pg_temp.try_exec(p_sql TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN '저장';
EXCEPTION WHEN OTHERS THEN
  RETURN format('거부 (%s)', SQLSTATE);
END;
$$;

CREATE FUNCTION pg_temp.expect(p_item TEXT, p_expected TEXT, p_sql TEXT) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.record(p_item, p_expected, pg_temp.try_exec(p_sql));
END;
$$;

-- 1. 전체 생성
DO $$
DECLARE
  v_tables INTEGER;
  v_types  INTEGER;
  v_idx    INTEGER;
BEGIN
  SELECT count(*) INTO v_tables FROM pg_tables
   WHERE schemaname = 'public'
     AND tablename IN ('users', 'equipment', 'request', 'badge', 'badge_event', 'sync_state');
  SELECT count(*) INTO v_types FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public' AND t.typname IN ('badge_status', 'badge_event_type');
  SELECT count(*) INTO v_idx FROM pg_indexes
   WHERE schemaname = 'public' AND indexname IN ('badge_request_id_idx', 'badge_event_badge_id_idx');
  PERFORM pg_temp.record('전체 생성 (테이블 6, 타입 2, 3절 인덱스 2)', '6/2/2',
    format('%s/%s/%s', v_tables, v_types, v_idx));
END;
$$;

-- users 기본 식별자가 UUID v7인지
DO $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인1', '부서', '010-1234-5678', '0x' || repeat('1', 40)) RETURNING id INTO v_id;
  PERFORM pg_temp.record('users 기본 식별자 UUID 버전', '7', uuid_extract_version(v_id)::TEXT);
END;
$$;

-- 2. 같은 지갑 주소의 사용자 2명
SELECT pg_temp.expect('같은 지갑 주소의 사용자 2명', '거부 (23505)', format(
  'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
  '확인1-중복', '부서', '010-1234-5678', '0x' || repeat('1', 40)));

-- 3. 대문자 지갑 주소
SELECT pg_temp.expect('대문자 지갑 주소', '거부 (23514)', format(
  'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
  '확인2', '부서', '010-1234-5678', '0x' || repeat('A', 40)));

-- 4. 대소문자 섞인 체크섬 주소의 배지
SELECT pg_temp.expect('대소문자 섞인 체크섬 주소의 배지', '거부 (23514)', format(
  'INSERT INTO badge (id, request_id, equipment_id, borrower_address, status) VALUES (1, 1, 1, %L, %L)',
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', 'ISSUED'));

-- 5. 없는 사용자로 신청
DO $$
DECLARE
  v_equipment BIGINT;
BEGIN
  INSERT INTO equipment (name) VALUES ('확인 장비 FK') RETURNING id INTO v_equipment;
  PERFORM pg_temp.expect('없는 사용자로 신청', '거부 (23503)', format(
    'INSERT INTO request (user_id, equipment_id, reason) VALUES (%L, %s, %L)',
    uuidv7(), v_equipment, '사유'));
END;
$$;

-- 6. 없는 신청의 배지, uint256 최댓값
SELECT pg_temp.expect('없는 신청의 배지, uint256 최댓값', '저장', format(
  'INSERT INTO badge (id, request_id, equipment_id, borrower_address, status) VALUES (%s, %s, %s, %L, %L)',
  '115792089237316195423570985008687907853269984665640564039457584007913129639935',
  '115792089237316195423570985008687907853269984665640564039457584007913129639935',
  '115792089237316195423570985008687907853269984665640564039457584007913129639935',
  '0x' || repeat('2', 40), 'ISSUED'));

-- 7. 배지 행이 없는 이벤트
SELECT pg_temp.expect('배지 행이 없는 이벤트', '저장', format(
  'INSERT INTO badge_event (tx_hash, log_index, event_type, badge_id, signer_address, block_number, block_time) VALUES (%L, 0, %L, 987654321, %L, 1, now())',
  '0x' || repeat('a', 64), 'ISSUED', '0x' || repeat('3', 40)));

-- 8. 같은 (트랜잭션 해시, 로그 인덱스) 이벤트
SELECT pg_temp.expect('같은 (트랜잭션 해시, 로그 인덱스) 이벤트', '거부 (23505)', format(
  'INSERT INTO badge_event (tx_hash, log_index, event_type, badge_id, signer_address, block_number, block_time) VALUES (%L, 0, %L, 987654321, %L, 1, now())',
  '0x' || repeat('a', 64), 'RECEIVED', '0x' || repeat('3', 40)));

-- 9. sync_state 첫 행 (블록 값 없음)
SELECT pg_temp.expect('sync_state 첫 행 (블록 값 없음)', '저장', format(
  'INSERT INTO sync_state (chain_id, contract_address, run_token) VALUES (31337, %L, %L)',
  '0x' || repeat('4', 40), uuidv7()));

-- 10. sync_state 두 번째 행
SELECT pg_temp.expect('sync_state 두 번째 행 (id = 2)', '거부 (23514)', format(
  'INSERT INTO sync_state (id, chain_id, contract_address, run_token) VALUES (2, 31337, %L, %L)',
  '0x' || repeat('4', 40), uuidv7()));

-- 11. 확인 완료 블록 번호만 저장
SELECT pg_temp.expect('확인 완료 블록 번호만 저장', '거부 (23514)',
  'UPDATE sync_state SET checked_block_number = 1 WHERE id = 1');

-- 12. 마지막 반영 블록 번호만 저장
SELECT pg_temp.expect('마지막 반영 블록 번호만 저장', '거부 (23514)',
  'UPDATE sync_state SET last_applied_block_number = 1 WHERE id = 1');

-- 13. 신청 상태 계산 (request LEFT JOIN badge)
DO $$
DECLARE
  v_user      UUID;
  v_equipment BIGINT;
  v_req_wait  BIGINT;
  v_req_rent  BIGINT;
  v_result    TEXT;
BEGIN
  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인5', '부서', '010-1234-5678', '0x' || repeat('5', 40)) RETURNING id INTO v_user;
  INSERT INTO equipment (name) VALUES ('확인 장비 상태') RETURNING id INTO v_equipment;
  INSERT INTO request (user_id, equipment_id, reason) VALUES (v_user, v_equipment, '사유1')
    RETURNING id INTO v_req_wait;
  INSERT INTO request (user_id, equipment_id, reason) VALUES (v_user, v_equipment, '사유2')
    RETURNING id INTO v_req_rent;
  INSERT INTO badge (id, request_id, equipment_id, borrower_address, status)
  VALUES (555, v_req_rent, v_equipment, '0x' || repeat('5', 40), 'RENTED');

  SELECT string_agg(coalesce(b.status::TEXT, '배지 없음'), ',' ORDER BY r.id) INTO v_result
    FROM request r LEFT JOIN badge b ON b.request_id = r.id
   WHERE r.id IN (v_req_wait, v_req_rent);
  PERFORM pg_temp.record('신청 상태 계산 (request LEFT JOIN badge)', '배지 없음,RENTED', v_result);
END;
$$;

-- 14. 트랜잭션 해시로 이벤트 조회 (처리 중 판단)
-- 확인용 행이 몇 개뿐이라 순차 스캔이 더 싸게 계산되므로 순차·비트맵 스캔을 끄고 계획을 본다.
DO $$
DECLARE
  v_line TEXT;
  v_plan TEXT := '';
BEGIN
  SET LOCAL enable_seqscan = off;
  SET LOCAL enable_bitmapscan = off;
  FOR v_line IN EXECUTE format(
    'EXPLAIN SELECT log_index FROM badge_event WHERE tx_hash = %L', '0x' || repeat('a', 64))
  LOOP
    v_plan := v_plan || v_line || ' ';
  END LOOP;
  RESET enable_seqscan;
  RESET enable_bitmapscan;
  PERFORM pg_temp.record('트랜잭션 해시로 이벤트 조회 (처리 중 판단)', 'Index Only Scan',
    CASE WHEN v_plan LIKE '%Index Only Scan%' THEN 'Index Only Scan' ELSE v_plan END);
END;
$$;

-- 15. 대문자 섞인 해시의 이벤트
SELECT pg_temp.expect('대문자 섞인 해시의 이벤트', '거부 (23514)', format(
  'INSERT INTO badge_event (tx_hash, log_index, event_type, badge_id, signer_address, block_number, block_time) VALUES (%L, 0, %L, 1, %L, 1, now())',
  '0x' || repeat('B', 32) || repeat('b', 32), 'ISSUED', '0x' || repeat('3', 40)));

-- 16. 사진 없는 장비
SELECT pg_temp.expect('사진 없는 장비', '저장',
  'INSERT INTO equipment (name) VALUES (''확인 장비 사진 없음'')');

-- 17. 사진 식별자 저장·교체, 형식 오류
DO $$
DECLARE
  v_equipment BIGINT;
  v_first     UUID := uuidv7();
  v_second    UUID := uuidv7();
  v_stored    UUID;
BEGIN
  INSERT INTO equipment (name, photo_id) VALUES ('확인 장비 사진', v_first) RETURNING id INTO v_equipment;
  UPDATE equipment SET photo_id = v_second WHERE id = v_equipment;
  SELECT photo_id INTO v_stored FROM equipment WHERE id = v_equipment;
  PERFORM pg_temp.record('사진 식별자 UUID v7 저장·교체', '교체됨, 버전 7',
    CASE WHEN v_stored = v_second THEN '교체됨' ELSE '교체 안 됨' END
      || ', 버전 ' || uuid_extract_version(v_stored)::TEXT);
  PERFORM pg_temp.expect('사진 식별자 형식 오류 (UUID 아닌 값)', '거부 (22P02)', format(
    'UPDATE equipment SET photo_id = %L WHERE id = %s', 'not-a-uuid', v_equipment));
END;
$$;

-- 18. 장비명 없는 장비
SELECT pg_temp.expect('장비명 없는 장비', '거부 (23502)',
  'INSERT INTO equipment (name) VALUES (NULL)');

-- 19. Hardhat 노드의 해시: 노드 확인 항목이라 이 스크립트 대상 아님
DO $$
BEGIN
  RAISE NOTICE 'SKIP | Hardhat 노드의 해시 (노드 확인 항목, DB 스크립트 대상 아님)';
END;
$$;

-- 20. refresh token 회전 UPDATE ... WHERE 이전 해시 (0006 user_session, API와 같은 조건)
DO $$
DECLARE
  v_user     UUID;
  v_session  UUID;
  v_old      TEXT := repeat('c', 64);
  v_new      TEXT := repeat('d', 64);
  v_rotate   INTEGER;
  v_reuse    INTEGER;
  v_deleted  INTEGER;
  v_expired  INTEGER;
  v_absolute INTEGER;
BEGIN
  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인6', '부서', '010-1234-5678', '0x' || repeat('6', 40))
  RETURNING id INTO v_user;
  INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  VALUES (v_user, v_old, now() + interval '7 days', now() + interval '30 days')
  RETURNING id INTO v_session;

  UPDATE user_session SET refresh_token_hash = v_new, expires_at = now() + interval '7 days',
         last_used_at = now()
   WHERE id = v_session AND refresh_token_hash = v_old
     AND expires_at > now() AND absolute_expires_at > now();
  GET DIAGNOSTICS v_rotate = ROW_COUNT;

  UPDATE user_session SET refresh_token_hash = v_new, expires_at = now() + interval '7 days',
         last_used_at = now()
   WHERE id = v_session AND refresh_token_hash = v_old
     AND expires_at > now() AND absolute_expires_at > now();
  GET DIAGNOSTICS v_reuse = ROW_COUNT;

  -- 재사용 감지: 그 세션 행만 지운다. 지운 뒤에는 새 해시로도 회전하지 않는다.
  DELETE FROM user_session WHERE id = v_session;
  UPDATE user_session SET refresh_token_hash = v_old
   WHERE id = v_session AND refresh_token_hash = v_new
     AND expires_at > now() AND absolute_expires_at > now();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  -- 유휴 만료가 지난 세션
  INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  VALUES (v_user, v_old, now() - interval '1 second', now() + interval '30 days')
  RETURNING id INTO v_session;
  UPDATE user_session SET refresh_token_hash = v_new
   WHERE id = v_session AND refresh_token_hash = v_old
     AND expires_at > now() AND absolute_expires_at > now();
  GET DIAGNOSTICS v_expired = ROW_COUNT;

  -- 절대 만료가 지난 세션 (유휴 만료도 같은 시각)
  INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  VALUES (v_user, v_old, now() - interval '1 second', now() - interval '1 second')
  RETURNING id INTO v_session;
  UPDATE user_session SET refresh_token_hash = v_new
   WHERE id = v_session AND refresh_token_hash = v_old
     AND expires_at > now() AND absolute_expires_at > now();
  GET DIAGNOSTICS v_absolute = ROW_COUNT;

  PERFORM pg_temp.record('refresh token 회전 (정상/재사용/세션 삭제 뒤/유휴 만료/절대 만료)',
    '1/0/0/0/0', format('%s/%s/%s/%s/%s', v_rotate, v_reuse, v_deleted, v_expired, v_absolute));
END;
$$;

-- 21. 세션 행의 해시 없음·형식 오류·없는 사용자·유휴 만료가 절대 만료를 넘음 (0006)
DO $$
DECLARE
  v_user UUID;
BEGIN
  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인7', '부서', '010-1234-5678', '0x' || repeat('7', 40))
  RETURNING id INTO v_user;
  PERFORM pg_temp.expect('세션 refresh 해시 없음', '거부 (23502)', format(
    'INSERT INTO user_session (user_id, expires_at, absolute_expires_at) VALUES (%L, now(), now())',
    v_user));
  PERFORM pg_temp.expect('세션 refresh 해시 형식 오류', '거부 (23514)', format(
    'INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at) VALUES (%L, %L, now(), now())',
    v_user, repeat('E', 64)));
  PERFORM pg_temp.expect('없는 사용자의 세션', '거부 (23503)', format(
    'INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at) VALUES (%L, %L, now(), now())',
    '00000000-0000-7000-8000-000000000000', repeat('e', 64)));
  PERFORM pg_temp.expect('세션 유휴 만료가 절대 만료보다 늦음', '거부 (23514)', format(
    'INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at) VALUES (%L, %L, now() + interval %L, now())',
    v_user, repeat('e', 64), '1 day'));
  PERFORM pg_temp.expect('세션 만료 없음', '거부 (23502)', format(
    'INSERT INTO user_session (user_id, refresh_token_hash) VALUES (%L, %L)',
    v_user, repeat('e', 64)));
END;
$$;

-- 22. CHAR 컬럼 수
DO $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT count(*) INTO v_count FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name IN ('users', 'equipment', 'request', 'badge', 'badge_event', 'sync_state',
                        'equipment_category', 'user_session')
     AND data_type = 'character';
  PERFORM pg_temp.record('CHAR 컬럼 수', '0', v_count::TEXT);
END;
$$;

-- 23. 짧은 지갑 주소(41자)
SELECT pg_temp.expect('짧은 지갑 주소(41자)', '거부 (23514)', format(
  'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
  '확인9', '부서', '010-1234-5678', '0x' || repeat('9', 39)));

-- 24. 뒤에 공백 1개 붙은 지갑 주소(43자): 저장되고 공백은 잘림
DO $$
DECLARE
  v_result TEXT;
  v_stored TEXT;
BEGIN
  v_result := pg_temp.try_exec(format(
    'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
    '확인10', '부서', '010-1234-5678', '0x' || repeat('0', 39) || 'f '));
  SELECT wallet_address INTO v_stored FROM users WHERE name = '확인10';
  PERFORM pg_temp.record('뒤에 공백 1개 붙은 지갑 주소(43자)', '저장, 42자',
    v_result || CASE WHEN v_stored IS NULL THEN '' ELSE ', ' || length(v_stored) || '자' END);
END;
$$;

-- 25. 3.7 두 인덱스 존재 확인 (0002)
DO $$
DECLARE
  v_badge   TEXT;
  v_request TEXT;
BEGIN
  SELECT indexdef INTO v_badge FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'badge_equipment_id_idx';
  SELECT indexdef INTO v_request FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'request_user_id_idx';
  PERFORM pg_temp.record('3.7 badge_equipment_id_idx', 'badge (equipment_id)',
    CASE WHEN v_badge LIKE '%ON public.badge USING btree (equipment_id)' THEN 'badge (equipment_id)'
         ELSE coalesce(v_badge, '없음') END);
  PERFORM pg_temp.record('3.7 request_user_id_idx', 'request (user_id)',
    CASE WHEN v_request LIKE '%ON public.request USING btree (user_id)' THEN 'request (user_id)'
         ELSE coalesce(v_request, '없음') END);
END;
$$;

-- 26. 0004 장비 분류(equipment_category)·equipment.category_id·users.is_user (3.8, 2026-10-22 결정)
DO $$
DECLARE
  v_name_type   TEXT;
  v_name_unique INTEGER;
  v_fk_delete   TEXT;
  v_cat_null    TEXT;
  v_is_user     TEXT;
  v_category    BIGINT;
  v_equipment   BIGINT;
  v_result      TEXT;
  v_user_flag   TEXT;
BEGIN
  -- 분류 이름: VARCHAR(50) NOT NULL, 단일 컬럼 UNIQUE 제약
  SELECT format('%s(%s) %s', data_type, character_maximum_length,
                CASE WHEN is_nullable = 'NO' THEN 'NOT NULL' ELSE 'NULL' END)
    INTO v_name_type FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'equipment_category' AND column_name = 'name';
  PERFORM pg_temp.record('0004 equipment_category.name 형식', 'character varying(50) NOT NULL',
    coalesce(v_name_type, '없음'));

  SELECT count(*) INTO v_name_unique FROM pg_constraint c
   WHERE c.conrelid = 'public.equipment_category'::regclass AND c.contype = 'u'
     AND c.conkey = ARRAY[(SELECT attnum FROM pg_attribute
                            WHERE attrelid = 'public.equipment_category'::regclass
                              AND attname = 'name')];
  PERFORM pg_temp.record('0004 equipment_category.name UNIQUE 제약', '1', v_name_unique::TEXT);

  PERFORM pg_temp.expect('0004 분류 이름 없음', '거부 (23502)',
    'INSERT INTO equipment_category (name) VALUES (NULL)');
  INSERT INTO equipment_category (name) VALUES ('확인 분류') RETURNING id INTO v_category;
  PERFORM pg_temp.expect('0004 같은 이름의 분류 2개', '거부 (23505)',
    'INSERT INTO equipment_category (name) VALUES (''확인 분류'')');
  PERFORM pg_temp.expect('0004 분류 이름 51자', '거부 (22001)', format(
    'INSERT INTO equipment_category (name) VALUES (%L)', repeat('가', 51)));

  -- equipment.category_id: NULL 허용, equipment_category(id) 참조, ON DELETE RESTRICT
  SELECT is_nullable INTO v_cat_null FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'equipment' AND column_name = 'category_id';
  PERFORM pg_temp.record('0004 equipment.category_id NULL 허용', 'YES', coalesce(v_cat_null, '없음'));

  SELECT format('%s %s', c.confrelid::regclass::TEXT, c.confdeltype) INTO v_fk_delete
    FROM pg_constraint c
   WHERE c.conrelid = 'public.equipment'::regclass AND c.contype = 'f'
     AND c.conkey = ARRAY[(SELECT attnum FROM pg_attribute
                            WHERE attrelid = 'public.equipment'::regclass
                              AND attname = 'category_id')];
  -- confdeltype 'r' = RESTRICT
  PERFORM pg_temp.record('0004 equipment.category_id 외래 키 (참조 테이블, ON DELETE)',
    'equipment_category r', coalesce(v_fk_delete, '없음'));

  PERFORM pg_temp.expect('0004 분류 없는 장비 (category_id NULL)', '저장',
    'INSERT INTO equipment (name) VALUES (''확인 장비 미분류'')');
  PERFORM pg_temp.expect('0004 없는 분류의 장비', '거부 (23503)',
    'INSERT INTO equipment (name, category_id) VALUES (''확인 장비 없는 분류'', -1)');
  INSERT INTO equipment (name, category_id) VALUES ('확인 장비 분류', v_category)
    RETURNING id INTO v_equipment;
  -- RESTRICT 거부 코드는 restrict_violation(23001) 또는 foreign_key_violation(23503)으로 본다
  -- (API의 in-use 판정과 같다).
  v_result := pg_temp.try_exec(format('DELETE FROM equipment_category WHERE id = %s', v_category));
  PERFORM pg_temp.record('0004 장비가 쓰는 분류 삭제', '거부',
    CASE WHEN v_result IN ('거부 (23001)', '거부 (23503)') THEN '거부' ELSE v_result END);

  -- users.is_user: BOOLEAN NOT NULL DEFAULT TRUE
  SELECT format('%s %s %s', data_type,
                CASE WHEN is_nullable = 'NO' THEN 'NOT NULL' ELSE 'NULL' END,
                coalesce(column_default, '기본값 없음'))
    INTO v_is_user FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_user';
  PERFORM pg_temp.record('0004 users.is_user 형식', 'boolean NOT NULL true', coalesce(v_is_user, '없음'));

  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인11', '부서', '010-1234-5678', '0x' || repeat('b', 40));
  SELECT is_user::TEXT INTO v_user_flag FROM users WHERE wallet_address = '0x' || repeat('b', 40);
  PERFORM pg_temp.record('0004 is_user 생략한 사용자 (기본값)', 'true', coalesce(v_user_flag, '없음'));
  PERFORM pg_temp.expect('0004 is_user NULL', '거부 (23502)', format(
    'INSERT INTO users (name, department, contact, wallet_address, is_user) VALUES (%L, %L, %L, %L, NULL)',
    '확인12', '부서', '010-1234-5678', '0x' || repeat('c', 40)));
END;
$$;

-- 27. 0005 장비 사용 중지 컬럼 (사용자 결정 2026-10-21): 기본 NULL(사용 중), 중지·재개
DO $$
DECLARE
  v_type      TEXT;
  v_nullable  TEXT;
  v_equipment BIGINT;
  v_default   TEXT;
  v_suspended TEXT;
  v_resumed   TEXT;
BEGIN
  SELECT data_type, is_nullable INTO v_type, v_nullable FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'equipment' AND column_name = 'suspended_at';
  PERFORM pg_temp.record('0005 equipment.suspended_at 컬럼', 'timestamp with time zone, NULL 허용',
    coalesce(v_type, '없음') || ', ' || CASE WHEN v_nullable = 'YES' THEN 'NULL 허용' ELSE 'NOT NULL' END);

  INSERT INTO equipment (name) VALUES ('확인 장비 중지') RETURNING id INTO v_equipment;
  SELECT CASE WHEN suspended_at IS NULL THEN 'NULL' ELSE '값 있음' END INTO v_default
    FROM equipment WHERE id = v_equipment;
  UPDATE equipment SET suspended_at = now() WHERE id = v_equipment;
  SELECT CASE WHEN suspended_at IS NULL THEN 'NULL' ELSE '값 있음' END INTO v_suspended
    FROM equipment WHERE id = v_equipment;
  UPDATE equipment SET suspended_at = NULL WHERE id = v_equipment;
  SELECT CASE WHEN suspended_at IS NULL THEN 'NULL' ELSE '값 있음' END INTO v_resumed
    FROM equipment WHERE id = v_equipment;
  PERFORM pg_temp.record('0005 장비 사용 중지·재개 (등록/중지/재개)', 'NULL/값 있음/NULL',
    format('%s/%s/%s', v_default, v_suspended, v_resumed));
END;
$$;

-- 28. 0006 기기별 세션 (사용자 결정 2026-10-23): users의 refresh 칼럼 제거, user_session 형식·인덱스,
--     한 사용자의 세션 여러 개, 세션 식별자 UUID v7, 사용자 행 삭제 때 세션 삭제
DO $$
DECLARE
  v_old_columns INTEGER;
  v_old_checks  INTEGER;
  v_columns     TEXT;
  v_index       INTEGER;
  v_user        UUID;
  v_session     UUID;
  v_sessions    INTEGER;
  v_after       INTEGER;
BEGIN
  SELECT count(*) INTO v_old_columns FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users'
     AND column_name IN ('refresh_token_hash', 'refresh_expires_at');
  SELECT count(*) INTO v_old_checks FROM pg_constraint
   WHERE conrelid = 'users'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%refresh%';
  PERFORM pg_temp.record('0006 users의 refresh 칼럼·CHECK 제거 (칼럼/CHECK)', '0/0',
    format('%s/%s', v_old_columns, v_old_checks));

  SELECT string_agg(format('%s %s %s', column_name, data_type,
           CASE WHEN is_nullable = 'YES' THEN 'NULL' ELSE 'NOT NULL' END), ', ' ORDER BY ordinal_position)
    INTO v_columns FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'user_session';
  PERFORM pg_temp.record('0006 user_session 칼럼',
    'id uuid NOT NULL, user_id uuid NOT NULL, refresh_token_hash character varying NOT NULL, '
    || 'expires_at timestamp with time zone NOT NULL, absolute_expires_at timestamp with time zone NOT NULL, '
    || 'created_at timestamp with time zone NOT NULL, last_used_at timestamp with time zone NOT NULL',
    coalesce(v_columns, '없음'));

  SELECT count(*) INTO v_index FROM pg_indexes
   WHERE schemaname = 'public' AND tablename = 'user_session'
     AND indexname = 'user_session_user_id_idx' AND indexdef LIKE '%(user_id)%';
  PERFORM pg_temp.record('0006 user_session_user_id_idx', '1', v_index::TEXT);

  INSERT INTO users (name, department, contact, wallet_address)
  VALUES ('확인13', '부서', '010-1234-5678', '0x' || repeat('d', 40))
  RETURNING id INTO v_user;
  INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  VALUES (v_user, repeat('1', 64), now() + interval '7 days', now() + interval '30 days')
  RETURNING id INTO v_session;
  INSERT INTO user_session (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  VALUES (v_user, repeat('2', 64), now() + interval '7 days', now() + interval '30 days');
  SELECT count(*) INTO v_sessions FROM user_session WHERE user_id = v_user;
  PERFORM pg_temp.record('0006 한 사용자의 세션 2개, 세션 식별자 UUID 버전', '2, 7',
    format('%s, %s', v_sessions, uuid_extract_version(v_session)));

  DELETE FROM users WHERE id = v_user;
  SELECT count(*) INTO v_after FROM user_session WHERE user_id = v_user;
  PERFORM pg_temp.record('0006 사용자 행 삭제 뒤 세션 수', '0', v_after::TEXT);
END;
$$;

-- 0007 연락처 형식 (사용자 요청 2026-10-23): 하이픈을 넣은 국내 전화번호만 저장한다
DO $$
DECLARE
  v_check   INTEGER;
  v_allowed TEXT[] := ARRAY['010-1234-5678', '011-123-4567', '02-123-4567', '031-1234-5678'];
  v_denied  TEXT[] := ARRAY['010-1010101-10101', '01012345678', '010-12ab-5678', '연락처', '',
                            ' 010-1234-5678', '110-1234-5678', '+82-10-1234-5678',
                            '０１０-１２３４-５６７８'];
  v_value   TEXT;
  v_no      INTEGER := 0;
BEGIN
  SELECT count(*) INTO v_check FROM pg_constraint
   WHERE conrelid = 'users'::regclass AND contype = 'c' AND conname = 'users_contact_format_check'
     AND pg_get_constraintdef(oid) LIKE '%^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$%';
  PERFORM pg_temp.record('0007 users_contact_format_check 정규식', '1', v_check::TEXT);

  FOREACH v_value IN ARRAY v_allowed LOOP
    v_no := v_no + 1;
    PERFORM pg_temp.expect(format('0007 연락처 허용 %L', v_value), '저장', format(
      'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
      '확인14', '부서', v_value, '0x' || lpad(v_no::TEXT, 40, 'e')));
  END LOOP;

  FOREACH v_value IN ARRAY v_denied LOOP
    v_no := v_no + 1;
    PERFORM pg_temp.expect(format('0007 연락처 거부 %L', v_value), '거부 (23514)', format(
      'INSERT INTO users (name, department, contact, wallet_address) VALUES (%L, %L, %L, %L)',
      '확인15', '부서', v_value, '0x' || lpad(v_no::TEXT, 40, 'e')));
  END LOOP;

  PERFORM pg_temp.expect('0007 정보 수정으로 형식이 틀린 연락처', '거부 (23514)', format(
    'UPDATE users SET contact = %L WHERE wallet_address = %L',
    '010-1010101-10101', '0x' || lpad('1', 40, 'e')));
END;
$$;

-- 판정
DO $$
DECLARE
  v_total INTEGER;
  v_fail  INTEGER;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT pass) INTO v_total, v_fail FROM check_result;
  RAISE NOTICE '합계: % 항목, 실패 %', v_total, v_fail;
  IF v_fail > 0 THEN
    RAISE EXCEPTION '확인 항목 % 개 실패', v_fail;
  END IF;
END;
$$;

ROLLBACK;
