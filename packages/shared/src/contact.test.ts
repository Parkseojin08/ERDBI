import { describe, expect, test } from "vitest";
import {
  CONTACT_EXAMPLE,
  CONTACT_PATTERN,
  CONTACT_PATTERN_SOURCE,
  isValidContact,
} from "./contact.ts";

describe("연락처 형식", () => {
  test.each([
    "010-1234-5678",
    "011-123-4567",
    "02-123-4567",
    "02-1234-5678",
    "031-1234-5678",
    "070-1234-5678",
  ])("허용: %s", (value) => {
    expect(isValidContact(value)).toBe(true);
  });

  test.each([
    ["가운데·끝 자리가 너무 긴 값", "010-1010101-10101"],
    ["하이픈 없음", "01012345678"],
    ["하이픈 일부만", "010-12345678"],
    ["문자 포함", "010-12a4-5678"],
    ["한글", "연락처"],
    ["빈 값", ""],
    ["0으로 시작하지 않음", "110-1234-5678"],
    ["지역번호 4자리", "0101-1234-5678"],
    ["가운데 2자리", "02-12-5678"],
    ["끝 3자리", "010-1234-567"],
    ["점 구분", "010.1234.5678"],
    ["앞뒤 공백(공백은 먼저 없앤다)", " 010-1234-5678 "],
    ["끝 줄바꿈", "010-1234-5678\n"],
    ["국제 번호", "+82-10-1234-5678"],
    ["전각 숫자", "０１０-１２３４-５６７８"],
  ])("거부: %s", (_name, value) => {
    expect(isValidContact(value)).toBe(false);
  });

  test("예시는 형식에 맞고, 정규식은 원문으로 만든다", () => {
    expect(isValidContact(CONTACT_EXAMPLE)).toBe(true);
    expect(CONTACT_PATTERN.source).toBe(CONTACT_PATTERN_SOURCE);
    expect(CONTACT_PATTERN.flags).toBe("");
  });
});
