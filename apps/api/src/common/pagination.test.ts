import { describe, expect, test } from "vitest";
import { escapeLike, parseRowId, toPageWindow } from "./pagination.ts";

describe("toPageWindow", () => {
  test.each([
    [1, 20, { limit: 20, offset: 0 }],
    [2, 20, { limit: 20, offset: 20 }],
    [5, 7, { limit: 7, offset: 28 }],
  ])("page %i, size %i", (page, size, expected) => {
    expect(toPageWindow({ page, size })).toEqual(expected);
  });

  test.each([
    [0, 20],
    [-1, 20],
    [1, 0],
    [1.5, 20],
    [1, Number.NaN],
  ])("page %s, size %s 거부", (page, size) => {
    expect(() => toPageWindow({ page, size })).toThrow(RangeError);
  });
});

describe("parseRowId", () => {
  test.each(["1", "42", "9223372036854775807"])("%s 통과", (value) => {
    expect(parseRowId(value)).toBe(value);
  });

  test.each([
    "",
    "0",
    "01",
    "-1",
    "1.0",
    "1e3",
    " 1",
    "abc",
    "0x1",
    "9223372036854775808",
    "12345678901234567890",
  ])("%j 거부", (value) => {
    expect(parseRowId(value)).toBeNull();
  });
});

describe("escapeLike", () => {
  test("% _ \\를 글자 그대로 찾게 바꾼다", () => {
    expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });

  test("다른 글자는 그대로 둔다", () => {
    expect(escapeLike("노트북 A-1")).toBe("노트북 A-1");
  });
});
