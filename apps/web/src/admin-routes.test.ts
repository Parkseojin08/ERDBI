import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type FunctionComponent } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { router } from "./router.tsx";
import { AdminCategoriesPage } from "./routes/admin-categories/admin-categories.tsx";
import { EquipmentNewPage } from "./routes/equipment-edit.tsx";
import { StatisticsPage } from "./routes/statistics/statistics.tsx";

// 관리자 메뉴 세 화면의 경로와 권한 확인, 예전 /admin 주소 옮기기를 검사한다.

const adminPages: [string, FunctionComponent][] = [
  ["/admin/categories", AdminCategoriesPage],
  ["/equipment/new", EquipmentNewPage],
  ["/statistics", StatisticsPage],
];

/** 형 단언 없이 객체의 속성을 읽는다. */
function prop(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

function routeOptions(path: string): unknown {
  const found = prop(router.routesByPath, path);
  if (found === undefined) throw new Error(`${path} 경로가 없습니다`);
  return prop(found, "options");
}

function redirectTarget(search: Record<string, unknown>): unknown {
  const beforeLoad = prop(routeOptions("/admin"), "beforeLoad");
  if (typeof beforeLoad !== "function") throw new Error("/admin에 beforeLoad가 없습니다");
  try {
    Reflect.apply(beforeLoad, undefined, [{ search }]);
  } catch (thrown) {
    return prop(prop(thrown, "options"), "to");
  }
  throw new Error("redirect가 일어나지 않았습니다");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("관리자 메뉴 화면 경로", () => {
  test.each(adminPages)("%s는 리다이렉트 없이 화면을 직접 그린다", (path, page) => {
    const options = routeOptions(path);
    expect(prop(options, "component")).toBe(page);
    expect(prop(options, "beforeLoad")).toBeUndefined();
  });

  test.each(adminPages)(
    "%s는 관리자 권한을 확인하기 전에는 내용과 데이터 요청이 없다",
    (_path, page) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const client = new QueryClient();
      const html = renderToString(
        createElement(QueryClientProvider, { client }, createElement(page)),
      );
      expect(html).toContain("관리자 권한을 확인하는 중입니다.");
      expect(html).not.toContain("<h1");
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );
});

describe("예전 관리자 페이지 주소 /admin", () => {
  test("검색 조건이 없으면 장비 분류 관리로 보낸다", () => {
    expect(redirectTarget({})).toBe("/admin/categories");
  });

  test("section에 맞는 화면으로 보낸다", () => {
    expect(redirectTarget({ section: "equipment" })).toBe("/equipment/new");
    expect(redirectTarget({ section: "statistics" })).toBe("/statistics");
    expect(redirectTarget({ section: "categories" })).toBe("/admin/categories");
  });
});
