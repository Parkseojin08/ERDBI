import { describe, expect, test } from "vitest";
import { ApiError } from "../../lib/api-client.ts";
import type { MeResponse } from "../../lib/api-schema.ts";
import { decideAdminAccess } from "./admin-access.ts";
import { adminLegacyTarget } from "./admin-redirect.ts";

const user = { name: "가", department: "나", contact: "010-1234-5678" };

function me(overrides: Partial<MeResponse>): MeResponse {
  return {
    address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    registered: true,
    isAdmin: true,
    user,
    ...overrides,
  };
}

const chainDown = new ApiError({
  type: "urn:erbdi:problem:chain-unavailable",
  title: "chain-unavailable",
  status: 503,
  instance: "/api/me",
  code: "chain-unavailable",
});

describe("관리자 화면 접근 판정", () => {
  test("판정 전에는 이전 값이 관리자여도 관리자 화면을 보이지 않는다", () => {
    expect(decideAdminAccess({ checked: false, error: null, me: me({}) })).toEqual({
      kind: "checking",
    });
    expect(decideAdminAccess({ checked: false, error: null, me: undefined }).kind).toBe("checking");
  });

  test("관리자가 아니면 권한 없음이다", () => {
    expect(decideAdminAccess({ checked: true, error: null, me: me({ isAdmin: false }) })).toEqual({
      kind: "denied",
    });
  });

  test("로그인하지 않았거나 가입 전이면 로그인 흐름으로 보낸다", () => {
    expect(decideAdminAccess({ checked: true, error: null, me: null }).kind).toBe("login");
    expect(
      decideAdminAccess({
        checked: true,
        error: null,
        me: me({ registered: false, user: null, isAdmin: true }),
      }).kind,
    ).toBe("login");
  });

  test("판정 실패(노드 장애 503)는 권한 없음과 구분한다", () => {
    const result = decideAdminAccess({ checked: true, error: chainDown, me: me({}) });
    expect(result).toEqual({ kind: "failed", error: chainDown });
  });

  test("관리자면 화면을 연다", () => {
    const value = me({});
    expect(decideAdminAccess({ checked: true, error: null, me: value })).toEqual({
      kind: "granted",
      me: value,
    });
  });
});

describe("예전 관리자 페이지 주소(/admin) 옮기기", () => {
  test("검색 조건이 없거나 기본값이면 장비 분류 관리로 보낸다", () => {
    expect(adminLegacyTarget({})).toBe("/admin/categories");
    expect(adminLegacyTarget({ section: "categories" })).toBe("/admin/categories");
  });

  test("section이 장비 등록·통계면 각 화면으로 보낸다", () => {
    expect(adminLegacyTarget({ section: "equipment" })).toBe("/equipment/new");
    expect(adminLegacyTarget({ section: "statistics" })).toBe("/statistics");
  });

  test("모르는 값은 장비 분류 관리로 보낸다", () => {
    expect(adminLegacyTarget({ section: "users" })).toBe("/admin/categories");
    expect(adminLegacyTarget({ section: 3 })).toBe("/admin/categories");
    expect(adminLegacyTarget({ section: "toString" })).toBe("/admin/categories");
  });
});
