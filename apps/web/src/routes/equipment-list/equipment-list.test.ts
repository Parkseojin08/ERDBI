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
import type { EquipmentListItem } from "../../lib/api-schema.ts";
import { EquipmentTable } from "./equipment-list.tsx";

// 장비 목록 표의 사진 칸. 사진을 누르면 그 장비 상세로 간다(링크). 사진 링크는 탭 순서와 보조 기술에서 빼고,
// 키보드 사용자는 같은 행의 장비명 링크로 같은 상세에 간다.

const withPhoto: EquipmentListItem = {
  id: "12",
  name: "노트북",
  hasPhoto: true,
  categoryId: null,
  categoryName: null,
  available: true,
  pending: false,
};

const withoutPhoto: EquipmentListItem = {
  ...withPhoto,
  id: "13",
  name: "빔프로젝터",
  hasPhoto: false,
};

/** 메모리 주소의 작은 라우터에서 표를 그린다. 링크 주소는 라우터가 만든다. */
async function render(items: readonly EquipmentListItem[]): Promise<string> {
  const rootRoute = createRootRoute({
    component: () => createElement(EquipmentTable, { items }),
  });
  const routes = ["/", "/equipment/$id", "/equipment/$id/request"].map((path) =>
    createRoute({ getParentRoute: () => rootRoute, path }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return renderToString(createElement(RouterProvider, { router }));
}

/** tbody의 행마다 칸(td) 내용을 차례로 돌려준다. */
function rows(html: string): string[][] {
  const body = html.match(/<tbody>(.*)<\/tbody>/)?.[1] ?? "";
  return [...body.matchAll(/<tr>(.*?)<\/tr>/g)].map((row) =>
    [...(row[1] ?? "").matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => cell[1] ?? ""),
  );
}

function anchors(cell: string): string[] {
  return [...cell.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
}

describe("장비 목록 사진 링크", () => {
  test("사진 칸의 사진은 그 장비 상세로 가는 링크 안에 있다", async () => {
    const [photoCell = ""] = rows(await render([withPhoto]))[0] ?? [];
    const [link, ...rest] = anchors(photoCell);
    expect(rest).toEqual([]);
    expect(link).toContain('href="/equipment/12"');
    expect(photoCell).toMatch(/^<a\b[^>]*><img\b[^>]*alt="노트북 사진"[^>]*\/?><\/a>$/);
  });

  test("사진이 없는 장비도 사진 없음 칸이 상세 링크 안에 있다", async () => {
    const [photoCell = ""] = rows(await render([withoutPhoto]))[0] ?? [];
    expect(anchors(photoCell)).toHaveLength(1);
    expect(photoCell).toContain('href="/equipment/13"');
    expect(photoCell).toContain("사진 없음");
    expect(photoCell.endsWith("</a>")).toBe(true);
  });

  test("사진 링크는 탭 순서와 보조 기술에서 빠지고, 같은 행의 장비명 링크가 같은 상세로 간다", async () => {
    for (const [index, row] of rows(await render([withPhoto, withoutPhoto])).entries()) {
      const item = [withPhoto, withoutPhoto][index];
      if (!item) throw new Error("행이 더 많습니다");
      const [photoCell = "", nameCell = ""] = row;
      const [photoLink = ""] = anchors(photoCell);
      expect(photoLink).toContain('tabindex="-1"');
      expect(photoLink).toContain('aria-hidden="true"');

      // 키보드·보조 기술 사용자의 길: 장비명 링크는 탭 순서에 있고 목적지가 사진 링크와 같다.
      const [nameLink = ""] = anchors(nameCell);
      expect(nameLink).toContain(`href="/equipment/${item.id}"`);
      expect(nameLink).not.toContain("tabindex");
      expect(nameLink).not.toContain("aria-hidden");
      expect(nameCell).toContain(`>${item.name}</a>`);
    }
  });

  test("사진 칸에 인라인 style이 없다", async () => {
    const html = await render([withPhoto, withoutPhoto]);
    expect(html).not.toContain("style=");
    expect(html).not.toContain("cursor");
  });
});
