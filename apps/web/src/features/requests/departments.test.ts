import { describe, expect, test } from "vitest";
import { requestDepartmentMaxLength } from "../../lib/api-schema.ts";
import {
  ALL_DEPARTMENTS,
  departmentFilterOptions,
  departmentNames,
  parseDepartmentFilter,
} from "./departments.ts";

// 신청 목록 부서 select의 옵션(관리자). GET /api/users 결과의 부서 값으로 만든다.

const users = (...departments: string[]) => departments.map((department) => ({ department }));

describe("부서 옵션", () => {
  test("앞뒤 공백을 없애고 같은 값은 하나로 모아 가나다순으로 둔다", () => {
    expect(
      departmentNames(users("연구팀", " 개발팀", "개발팀 ", "\t총무팀\n", "연구팀", "개발팀")),
    ).toEqual(["개발팀", "연구팀", "총무팀"]);
  });

  test("가운데 공백과 대소문자는 다른 부서로 둔다(API의 정확히 같음과 같은 기준)", () => {
    expect(departmentNames(users("개발 팀", "개발팀", "QA", "qa"))).toEqual(
      ["개발 팀", "개발팀", "QA", "qa"].toSorted((a, b) => a.localeCompare(b, "ko")),
    );
  });

  test("한글은 가나다순, 영문·숫자와 섞여도 localeCompare(ko) 순서다", () => {
    const names = departmentNames(users("하늘팀", "가람팀", "나래팀", "Design", "1팀"));
    expect(names).toEqual(
      ["하늘팀", "가람팀", "나래팀", "Design", "1팀"].toSorted((a, b) => a.localeCompare(b, "ko")),
    );
    expect(names.indexOf("가람팀")).toBeLessThan(names.indexOf("나래팀"));
    expect(names.indexOf("나래팀")).toBeLessThan(names.indexOf("하늘팀"));
  });

  test("빈 값·공백만 있는 부서는 옵션에 넣지 않는다", () => {
    expect(departmentNames(users("", "   ", "개발팀"))).toEqual(["개발팀"]);
    expect(departmentNames([])).toEqual([]);
  });

  test("select 옵션은 전체가 맨 앞이고 값은 부서 이름 그대로다", () => {
    expect(departmentFilterOptions(users("연구팀", "개발팀", "개발팀"), undefined)).toEqual([
      { value: ALL_DEPARTMENTS, label: "전체" },
      { value: "개발팀", label: "개발팀" },
      { value: "연구팀", label: "연구팀" },
    ]);
  });

  test("사용자 목록이 없으면(불러오는 중·실패) 전체만, 고른 부서가 있으면 그 값도 둔다", () => {
    expect(departmentFilterOptions(undefined, undefined)).toEqual([
      { value: ALL_DEPARTMENTS, label: "전체" },
    ]);
    expect(departmentFilterOptions(undefined, "개발팀")).toEqual([
      { value: ALL_DEPARTMENTS, label: "전체" },
      { value: "개발팀", label: "개발팀" },
    ]);
  });

  test("고른 부서가 목록에 없으면 전체 다음에 더하고, 있으면 더하지 않는다", () => {
    expect(departmentFilterOptions(users("개발팀"), "탈퇴한 사람의 부서")).toEqual([
      { value: ALL_DEPARTMENTS, label: "전체" },
      { value: "탈퇴한 사람의 부서", label: "탈퇴한 사람의 부서" },
      { value: "개발팀", label: "개발팀" },
    ]);
    expect(departmentFilterOptions(users(" 개발팀 "), "개발팀")).toHaveLength(2);
  });
});

describe("부서 거름 값", () => {
  test("앞뒤 공백을 없앤 값을 쓰고 빈 값·문자열이 아닌 값은 전체(undefined)다", () => {
    expect(parseDepartmentFilter("  개발팀\t")).toBe("개발팀");
    expect(parseDepartmentFilter("")).toBeUndefined();
    expect(parseDepartmentFilter("   ")).toBeUndefined();
    expect(parseDepartmentFilter(123)).toBeUndefined();
    expect(parseDepartmentFilter(null)).toBeUndefined();
    expect(parseDepartmentFilter(["개발팀"])).toBeUndefined();
  });

  test("명세의 최대 글자 수(100, 코드 포인트 기준)까지 받는다", () => {
    expect(requestDepartmentMaxLength).toBe(100);
    expect(parseDepartmentFilter("가".repeat(100))).toBe("가".repeat(100));
    expect(parseDepartmentFilter("가".repeat(101))).toBeUndefined();
    // 서로게이트 쌍 글자(확장 한자)도 한 글자로 센다(DB VARCHAR와 같은 기준).
    expect(parseDepartmentFilter("\u{20000}".repeat(100))).toBe("\u{20000}".repeat(100));
    expect(parseDepartmentFilter("\u{20000}".repeat(101))).toBeUndefined();
  });

  test("DB가 담을 수 없는 문자(U+0000)가 있으면 전체로 본다", () => {
    expect(parseDepartmentFilter("개발\u0000팀")).toBeUndefined();
  });
});
