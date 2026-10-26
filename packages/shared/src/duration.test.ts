import { describe, expect, test } from "vitest";
import { parseDurationMs } from "./duration.ts";

describe("parseDurationMs", () => {
  test.each([
    ["1s", 1000],
    ["60s", 60_000],
    ["15m", 900_000],
    ["1h", 3_600_000],
    ["7d", 604_800_000],
  ])("%s는 %d밀리초다", (value, expected) => {
    expect(parseDurationMs(value)).toBe(expected);
  });

  test.each(["", "60", "0s", "01s", "-1s", "1.5s", "1w", "1 s", " 1s", "1S", "s"])(
    "%j는 형식이 아니다",
    (value) => {
      expect(parseDurationMs(value)).toBeNull();
    },
  );
});
