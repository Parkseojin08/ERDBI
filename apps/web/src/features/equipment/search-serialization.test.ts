import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  defaultStringifySearch,
} from "@tanstack/react-router";
import { describe, expect, test } from "vitest";
import { parseRequestSearch } from "../requests/status.ts";
import { parseEquipmentSearch } from "./search.ts";
import { parseSearch, stringifySearch } from "./search-serialization.ts";

/** 실제 라우터와 같은 직렬화로 장비 목록(/)과 신청 목록(/requests)만 둔 라우터 */
function createTestRouter(initial: string) {
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/",
    validateSearch: parseEquipmentSearch,
  });
  const requests = createRoute({
    getParentRoute: () => root,
    path: "/requests",
    validateSearch: parseRequestSearch,
  });
  const history = createMemoryHistory({ initialEntries: [initial] });
  const router = createRouter({
    routeTree: root.addChildren([list, requests]),
    history,
    // 시험은 node에서 돈다(document 없음). 브라우저처럼 이동을 주소 기록에 남기게 한다.
    isServer: false,
    origin: "http://localhost:5173",
    parseSearch,
    stringifySearch,
  });
  return { router, history };
}

describe("분류 거름 주소 표기", () => {
  test("categoryId는 따옴표 없이 쓰고 문자열로 읽는다", () => {
    expect(stringifySearch({ categoryId: "3" })).toBe("?categoryId=3");
    expect(stringifySearch({ q: "노트북", categoryId: "none", page: 2 })).toBe(
      `?q=${encodeURIComponent("노트북")}&page=2&categoryId=none`,
    );
    expect(parseSearch("?categoryId=3")).toEqual({ categoryId: "3" });
    // BIGINT 최댓값도 자릿수를 잃지 않는다.
    expect(parseSearch("?categoryId=9223372036854775807")).toEqual({
      categoryId: "9223372036854775807",
    });
    // 예전 주소(따옴표로 감싼 값)도 읽는다.
    expect(parseSearch("?categoryId=%223%22")).toEqual({ categoryId: "3" });
  });

  test("categoryId가 아닌 값과 형식이 아닌 categoryId는 기본 방식 그대로다", () => {
    for (const search of [
      { q: "123", page: 2 },
      { status: "ISSUED", renterId: "0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" },
      { categoryId: "abc" },
      { categoryId: 3 },
    ]) {
      expect(stringifySearch(search)).toBe(defaultStringifySearch(search));
    }
    expect(parseSearch("?q=%22123%22&page=2")).toEqual({ q: "123", page: 2 });
  });

  test("이동하면 주소가 ?categoryId=3이고, 새로고침(같은 주소로 다시 열기)해도 같은 분류다", async () => {
    const first = createTestRouter("/");
    await first.router.load();
    await first.router.navigate({ to: "/", search: { q: "카메라", categoryId: "3" } });
    const href = first.history.location.href;
    expect(href).toBe(`/?q=${encodeURIComponent("카메라")}&categoryId=3`);

    const reloaded = createTestRouter(href);
    await reloaded.router.load();
    expect(reloaded.router.state.location.search).toEqual({ q: "카메라", categoryId: "3" });
    expect(reloaded.router.state.matches.at(-1)?.search).toEqual({ q: "카메라", categoryId: "3" });
  });

  test("뒤로 가기 하면 이전 분류로 돌아간다", async () => {
    const { router, history } = createTestRouter("/?categoryId=3");
    await router.load();
    expect(router.state.location.search).toEqual({ categoryId: "3" });

    await router.navigate({ to: "/", search: { categoryId: "none" } });
    expect(history.location.href).toBe("/?categoryId=none");
    await router.navigate({ to: "/", search: {} });
    expect(history.location.href).toBe("/");

    history.back();
    await router.load();
    expect(history.location.href).toBe("/?categoryId=none");
    expect(router.state.location.search).toEqual({ categoryId: "none" });

    history.back();
    await router.load();
    expect(history.location.href).toBe("/?categoryId=3");
    expect(router.state.location.search).toEqual({ categoryId: "3" });
  });

  test("다른 라우트의 주소 표기는 바뀌지 않는다", async () => {
    const { router, history } = createTestRouter("/");
    await router.load();
    await router.navigate({ to: "/requests", search: { status: "RENTED" } });
    expect(history.location.href).toBe("/requests?status=RENTED");
  });
});
