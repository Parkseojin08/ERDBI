// 실행 잠금을 확인한다(DB 없이 pg_try_advisory_lock 형식만 본다).
import { describe, expect, test } from "vitest";
import { newRunToken } from "./lock.ts";

describe("newRunToken", () => {
  test("UUID 형식의 토큰을 만든다", () => {
    const first = newRunToken();
    const second = newRunToken();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(first).not.toBe(second);
  });
});
