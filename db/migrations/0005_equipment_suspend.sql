-- 0005: 장비 사용 중지 (원본에 없는 기능, 사용자 결정 2026-10-21·2026-10-22 재개)
-- 기존 장비는 suspended_at이 NULL(사용 중)이다. 장비 삭제 대신 중지만 하고, 행·사진은 지우지 않는다.

ALTER TABLE equipment
  ADD COLUMN suspended_at TIMESTAMPTZ; /* 사용 중지 시각, NULL이면 사용 중. 장비 행·사진은 지우지 않는다(사용자 결정 2026-10-21) */
