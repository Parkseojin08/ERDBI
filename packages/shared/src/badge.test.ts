// DB 배지 상태 코드 대응과 전환 검사를 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import {
  badgeStatusCodeFromContract,
  badgeStatusCodeToContract,
  isValidTransition,
} from "./badge.ts";

describe("badgeStatusCodeFromContract", () => {
  test("컨트랙트 숫자를 DB 코드로 바꾼다", () => {
    expect(badgeStatusCodeFromContract(1)).toBe("ISSUED");
    expect(badgeStatusCodeFromContract(2)).toBe("RENTED");
    expect(badgeStatusCodeFromContract(3)).toBe("RETURNED");
  });

  test("0(None, 배지 없음)과 범위 밖 값은 null이다", () => {
    expect(badgeStatusCodeFromContract(0)).toBeNull();
    expect(badgeStatusCodeFromContract(4)).toBeNull();
  });

  test("DB 코드와 컨트랙트 숫자가 왕복한다", () => {
    expect(badgeStatusCodeToContract("ISSUED")).toBe(1);
    expect(badgeStatusCodeToContract("RENTED")).toBe(2);
    expect(badgeStatusCodeToContract("RETURNED")).toBe(3);
  });
});

describe("isValidTransition", () => {
  test("발급은 행이 없을 때만 가능하다", () => {
    expect(isValidTransition(null, "ISSUED")).toBe(true);
    expect(isValidTransition("ISSUED", "ISSUED")).toBe(false);
    expect(isValidTransition("RETURNED", "ISSUED")).toBe(false);
  });

  test("수령은 ISSUED에서만 가능하다", () => {
    expect(isValidTransition("ISSUED", "RECEIVED")).toBe(true);
    expect(isValidTransition(null, "RECEIVED")).toBe(false);
    expect(isValidTransition("RENTED", "RECEIVED")).toBe(false);
    expect(isValidTransition("RETURNED", "RECEIVED")).toBe(false);
  });

  test("반납은 RENTED에서만 가능하다", () => {
    expect(isValidTransition("RENTED", "RETURNED")).toBe(true);
    expect(isValidTransition(null, "RETURNED")).toBe(false);
    expect(isValidTransition("ISSUED", "RETURNED")).toBe(false);
    expect(isValidTransition("RETURNED", "RETURNED")).toBe(false);
  });
});
