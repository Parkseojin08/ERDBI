import { describe, expect, test } from "vitest";
import {
  isLowercaseAddress,
  isLowercaseHash,
  normalizeAddress,
  normalizeHash,
} from "./normalize.ts";

const CHECKSUM_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const LOWER_ADDRESS = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const LOWER_HASH = `0x${"ab".repeat(32)}`;

describe("normalizeAddress", () => {
  test("EIP-55 형식 주소를 소문자로 바꾼다", () => {
    expect(normalizeAddress(CHECKSUM_ADDRESS)).toBe(LOWER_ADDRESS);
  });

  test("0X 접두사와 대문자만 있는 주소도 소문자로 바꾼다", () => {
    expect(normalizeAddress(LOWER_ADDRESS.toUpperCase())).toBe(LOWER_ADDRESS);
  });

  test.each([
    ["짧은 주소", LOWER_ADDRESS.slice(0, 41)],
    ["뒤에 공백이 붙은 주소", `${LOWER_ADDRESS} `],
    ["접두사 없는 주소", LOWER_ADDRESS.slice(2)],
    ["16진수가 아닌 문자", `0x${"g".repeat(40)}`],
    ["빈 값", ""],
  ])("%s는 거부한다", (_name, value) => {
    expect(() => normalizeAddress(value)).toThrow(TypeError);
  });
});

describe("normalizeHash", () => {
  test("대문자 해시를 소문자로 바꾼다", () => {
    expect(normalizeHash(LOWER_HASH.toUpperCase())).toBe(LOWER_HASH);
  });

  test("길이가 다른 해시는 거부한다", () => {
    expect(() => normalizeHash(LOWER_ADDRESS)).toThrow(TypeError);
  });
});

describe("형식 검사", () => {
  test("소문자만 통과한다", () => {
    expect(isLowercaseAddress(LOWER_ADDRESS)).toBe(true);
    expect(isLowercaseAddress(CHECKSUM_ADDRESS)).toBe(false);
    expect(isLowercaseHash(LOWER_HASH)).toBe(true);
    expect(isLowercaseHash(LOWER_HASH.toUpperCase())).toBe(false);
  });
});
