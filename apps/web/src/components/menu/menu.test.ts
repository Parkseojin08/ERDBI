import { expect, test } from "vitest";
import type { MeResponse } from "../../lib/api-schema.ts";
import { hasMenu, menuItemCurrent, visibleMenu } from "./menu.ts";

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
    common: ["장비 목록", "신청 목록"],
    admin: [],
  });
});

test("관리자에게는 관리자 메뉴 세 개가 보이고 관리자 페이지 항목은 없다", () => {
  expect(labels(me({ isAdmin: true }))).toEqual({
    common: ["장비 목록", "신청 목록"],
    admin: ["장비 분류 관리", "장비 등록", "통계"],
  });
  expect(labels(me({ isAdmin: true })).admin).not.toContain("관리자 페이지");
});

test("관리자 메뉴는 각 화면 주소를 가리키고 대여자에게는 하나도 없다", () => {
  const admin = visibleMenu(me({ isAdmin: true })).admin;
  expect(admin.map((item) => item.to)).toEqual([
    "/admin/categories",
    "/equipment/new",
    "/statistics",
  ]);
  const renterPaths = [...visibleMenu(me({ isAdmin: false })).common].map((item) => item.to);
  for (const item of admin) expect(renterPaths).not.toContain(item.to);
});

test("메뉴 항목마다 아이콘이 있고 경로가 겹치지 않는다", () => {
  const menu = visibleMenu(me({ isAdmin: true }));
  const items = [...menu.common, ...menu.admin];
  expect(items.map((item) => item.icon)).toEqual([
    "equipment",
    "requests",
    "categories",
    "equipment-new",
    "statistics",
  ]);
  expect(new Set(items.map((item) => item.to)).size).toBe(items.length);
});

test("사이드바 메뉴에는 내 정보가 없다(상단 바 지갑 주소로 연다)", () => {
  for (const isAdmin of [false, true]) {
    const menu = visibleMenu(me({ isAdmin }));
    const items = [...menu.common, ...menu.admin];
    expect(items.map((item) => item.label)).not.toContain("내 정보");
    expect(items.map((item) => item.to)).not.toContain("/profile");
  }
});

test("메뉴가 없으면 메뉴 버튼을 그리지 않는다", () => {
  expect(hasMenu(visibleMenu(null))).toBe(false);
  expect(hasMenu(visibleMenu(me({ registered: false, user: null })))).toBe(false);
  expect(hasMenu(visibleMenu(me({ isAdmin: false })))).toBe(true);
});

test("현재 경로와 같은 항목만 aria-current page다", () => {
  expect(menuItemCurrent("/", "/")).toBe("page");
  expect(menuItemCurrent("/requests", "/requests")).toBe("page");
  expect(menuItemCurrent("/requests/", "/requests")).toBe("page");
  expect(menuItemCurrent("/admin/categories", "/admin/categories")).toBe("page");
  expect(menuItemCurrent("/equipment/new", "/equipment/new")).toBe("page");
  expect(menuItemCurrent("/statistics", "/statistics")).toBe("page");
  expect(menuItemCurrent("/statistics", "/admin/categories")).toBeNull();
  expect(menuItemCurrent("/requests", "/")).toBeNull();
  expect(menuItemCurrent("/profile", "/requests")).toBeNull();
  expect(menuItemCurrent("/profile", "/")).toBeNull();
  expect(menuItemCurrent("/login", "/")).toBeNull();
});

test("상세 화면에서는 위 메뉴 항목이 section으로 표시된다", () => {
  expect(menuItemCurrent("/requests/12", "/requests")).toBe("section");
  expect(menuItemCurrent("/equipment/3", "/")).toBe("section");
  expect(menuItemCurrent("/equipment/3/edit", "/")).toBe("section");
  expect(menuItemCurrent("/equipment/3/request", "/")).toBe("section");
  expect(menuItemCurrent("/equipment/3", "/requests")).toBeNull();
  // 이름이 앞부분만 같은 경로는 아래 화면이 아니다.
  expect(menuItemCurrent("/requestsx", "/requests")).toBeNull();
  expect(menuItemCurrent("/statisticsx", "/statistics")).toBeNull();
});

test("장비 등록 화면에서는 장비 등록만 현재 항목이고 장비 목록은 표시하지 않는다", () => {
  expect(menuItemCurrent("/equipment/new", "/equipment/new")).toBe("page");
  expect(menuItemCurrent("/equipment/new", "/")).toBeNull();
  expect(menuItemCurrent("/equipment/new/", "/")).toBeNull();
  // 장비 상세는 여전히 장비 목록 아래다.
  expect(menuItemCurrent("/equipment/12", "/")).toBe("section");
  expect(menuItemCurrent("/equipment/12", "/equipment/new")).toBeNull();
});

test("준비 중 항목(경로 없음)은 현재 항목이 되지 않는다", () => {
  expect(menuItemCurrent("/", null)).toBeNull();
});
