import { expect, test } from "vitest";
import type { MeResponse } from "../lib/api-schema.ts";
import { visibleMenu } from "./menu.ts";

const user = {
  name: "가",
  department: "나",
  contact: "010-1234-5678",
};

function me(overrides: Partial<MeResponse>): MeResponse {
  return {
    address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    registered: true,
    isAdmin: false,
    user,
    ...overrides,
  };
}

function labels(value: MeResponse | null | undefined) {
  const menu = visibleMenu(value);
  return {
    common: menu.common.map((item) => item.label),
    admin: menu.admin.map((item) => item.label),
  };
}

test("로그인 전과 가입 전에는 메뉴가 없다", () => {
  expect(labels(null)).toEqual({ common: [], admin: [] });
  expect(labels(undefined)).toEqual({ common: [], admin: [] });
  expect(labels(me({ registered: false, user: null, isAdmin: true }))).toEqual({
    common: [],
    admin: [],
  });
});

test("대여자에게는 관리자 메뉴가 보이지 않는다", () => {
  expect(labels(me({ isAdmin: false }))).toEqual({
    common: ["장비 목록", "신청 목록", "내 정보"],
    admin: [],
  });
});

test("관리자에게는 관리자 메뉴가 보인다", () => {
  expect(labels(me({ isAdmin: true }))).toEqual({
    common: ["장비 목록", "신청 목록", "내 정보"],
    admin: ["관리자 페이지"],
  });
});

test("관리자 메뉴는 관리자 페이지 하나로 모으고 관리자 페이지 주소를 가리킨다", () => {
  const admin = visibleMenu(me({ isAdmin: true })).admin;
  expect(admin.map((item) => item.to)).toEqual(["/admin"]);
  expect(visibleMenu(me({ isAdmin: false })).admin.some((item) => item.to === "/admin")).toBe(
    false,
  );
});
