import { describe, expect, test } from "vitest";
import { type DrawerEvent, nextDrawer, WIDE_MEDIA_QUERY } from "./drawer.ts";

describe("메뉴 버튼", () => {
  test("닫힌 서랍을 열면 메뉴 안으로 포커스를 옮긴다", () => {
    expect(nextDrawer(false, "toggle")).toEqual({
      open: true,
      focusMenu: true,
      focusButton: false,
    });
  });

  test("열린 서랍을 버튼으로 닫으면 포커스는 버튼에 둔다", () => {
    expect(nextDrawer(true, "toggle")).toEqual({
      open: false,
      focusMenu: false,
      focusButton: true,
    });
  });
});

describe("열린 서랍 닫기", () => {
  test.each<DrawerEvent>(["escape", "outside", "select", "close"])(
    "%s이면 닫고 포커스를 메뉴 버튼으로 돌려준다",
    (event) => {
      expect(nextDrawer(true, event)).toEqual({ open: false, focusMenu: false, focusButton: true });
    },
  );

  test.each<DrawerEvent>(["focus-left", "wide"])("%s이면 닫되 포커스는 옮기지 않는다", (event) => {
    expect(nextDrawer(true, event)).toEqual({ open: false, focusMenu: false, focusButton: false });
  });
});

describe("닫힌 서랍", () => {
  test.each<DrawerEvent>(["escape", "outside", "select", "close", "focus-left", "wide"])(
    "%s에는 아무것도 하지 않는다(넓은 화면에서 메뉴를 골라도 포커스가 튀지 않는다)",
    (event) => {
      expect(nextDrawer(false, event)).toEqual({
        open: false,
        focusMenu: false,
        focusButton: false,
      });
    },
  );
});

test("넓은 화면 기준 폭은 768px이다", () => {
  expect(WIDE_MEDIA_QUERY).toBe("(min-width: 768px)");
});
