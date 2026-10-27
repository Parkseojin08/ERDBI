import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  AccountLink,
  accountLinkLabel,
  isProfilePage,
  shortAddress,
} from "./root-layout-account.tsx";

// 상단 바의 지갑 주소가 내 정보로 가는 링크인지, 이름과 현재 표시가 맞는지 검사한다.

const address = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

/** 메모리 주소의 작은 라우터에서 계정 표시를 그린다. 링크 주소와 활성 판정은 라우터가 만든다. */
async function render(pathname: string, registered: boolean): Promise<string> {
  const rootRoute = createRootRoute({
    component: () => createElement(AccountLink, { address, registered, pathname }),
  });
  const routes = ["/", "/profile", "/requests"].map((path) =>
    createRoute({ getParentRoute: () => rootRoute, path }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [pathname] }),
  });
  await router.load();
  return renderToString(createElement(RouterProvider, { router }));
}

function anchor(html: string): string {
  const found = html.match(/<a\b[^>]*>/);
  if (!found) throw new Error("링크가 없습니다");
  return found[0];
}

describe("상단 바 계정 링크", () => {
  test("줄인 주소와 접근 가능한 이름에 내 정보가 들어간다", () => {
    expect(shortAddress(address)).toBe("0x7099…79c8");
    expect(accountLinkLabel(address)).toBe("내 정보(지갑 주소 0x7099…79c8)");
  });

  test("가입한 사용자에게는 /profile로 가는 링크다", async () => {
    const html = await render("/", true);
    const tag = anchor(html);
    expect(tag).toContain('href="/profile"');
    expect(tag).toContain('aria-label="내 정보(지갑 주소 0x7099…79c8)"');
    expect(tag).not.toContain("aria-current");
    expect(html).toContain("0x7099…79c8");
  });

  test("내 정보 화면에서는 aria-current=page와 현재 표시가 붙는다", async () => {
    const tag = anchor(await render("/profile", true));
    expect(tag).toContain('aria-current="page"');
    expect(tag).toContain('data-current="page"');
  });

  test("다른 화면에서는 현재 표시가 없다", async () => {
    const tag = anchor(await render("/requests", true));
    expect(tag).not.toContain("aria-current");
    expect(tag).not.toContain("data-current");
  });

  test("가입 전에는 링크 없이 주소만 보인다", async () => {
    const html = await render("/", false);
    expect(html).not.toContain("<a");
    expect(html).toContain("0x7099…79c8");
  });

  test("내 정보 화면 판정은 끝의 /를 무시하고 아래 경로는 포함하지 않는다", () => {
    expect(isProfilePage("/profile")).toBe(true);
    expect(isProfilePage("/profile/")).toBe(true);
    expect(isProfilePage("/profilex")).toBe(false);
    expect(isProfilePage("/")).toBe(false);
  });
});
