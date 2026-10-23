import { describe, expect, test } from "vitest";
import { lastPage, pageWindow, parsePage } from "./pagination.ts";

describe("pageWindow", () => {
  test("쪽이 적으면 모든 쪽을 보인다", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(2, 3)).toEqual([1, 2, 3]);
  });

  test("현재 쪽을 가운데에 둔다", () => {
    expect(pageWindow(5, 10)).toEqual([3, 4, 5, 6, 7]);
  });

  test("앞 끝에 닿으면 뒤로 채운다", () => {
    expect(pageWindow(1, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(2, 10)).toEqual([1, 2, 3, 4, 5]);
  });

  test("뒤 끝에 닿으면 앞으로 채운다", () => {
    expect(pageWindow(10, 10)).toEqual([6, 7, 8, 9, 10]);
    expect(pageWindow(9, 10)).toEqual([6, 7, 8, 9, 10]);
  });

  test("범위 밖 쪽 번호는 끝 쪽으로 맞춘다", () => {
    expect(pageWindow(30, 4)).toEqual([1, 2, 3, 4]);
    expect(pageWindow(0, 4)).toEqual([1, 2, 3, 4]);
  });
});

describe("lastPage·parsePage", () => {
  test("행이 없어도 마지막 쪽은 1이다", () => {
    expect(lastPage(0, 20)).toBe(1);
    expect(lastPage(41, 20)).toBe(3);
  });

  test("양의 정수가 아니면 1쪽이다", () => {
    expect(parsePage("3")).toBe(3);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("abc")).toBe(1);
  });
});
