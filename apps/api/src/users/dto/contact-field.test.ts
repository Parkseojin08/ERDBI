import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTACT_PATTERN_SOURCE } from "@erbdi/shared";
import { describe, expect, test } from "vitest";
import { CONTACT_FORMAT_MESSAGE } from "./contact-field.ts";

// 연락처 정규식이 한 값인지 확인한다: API 검증·OpenAPI pattern(@erbdi/shared)과 DB CHECK(0007).
describe("연락처 형식의 기준", () => {
  test("DB CHECK(0007)의 정규식이 @erbdi/shared와 같다", () => {
    const sql = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "..",
        "..",
        "..",
        "..",
        "db",
        "migrations",
        "0007_users_contact_format.sql",
      ),
      "utf8",
    );
    const patterns = [...sql.matchAll(/contact !?~ '([^']+)'/g)].map((match) => match[1]);
    // 기존 행 검사(DO 블록)와 CHECK 제약 두 곳 이상
    expect(patterns.length).toBeGreaterThanOrEqual(2);
    for (const pattern of patterns) expect(pattern).toBe(CONTACT_PATTERN_SOURCE);
  });

  test("오류 메시지에는 예시가 있다", () => {
    expect(CONTACT_FORMAT_MESSAGE).toContain("010-1234-5678");
  });
});
