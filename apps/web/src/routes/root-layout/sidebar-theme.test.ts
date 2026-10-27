import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { WIDE_MEDIA_QUERY } from "@/components/drawer.ts";

// 사이드바 색 토큰이 밝은 화면·어두운 화면 모두에 있고, 글자 4.5:1·포커스 링 3:1 이상인지 검사한다.

const styles = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
const layoutCss = readFileSync(new URL("./root-layout.module.css", import.meta.url), "utf8");

function block(selector: string): Record<string, string> {
  const start = styles.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} 블록이 없습니다`);
  const body = styles.slice(start, styles.indexOf("\n}", start));
  const tokens: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/(--color-sidebar-[a-z-]+):\s*(#[0-9a-f]{6});/g)) {
    if (name && value) tokens[name] = value;
  }
  return tokens;
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const themes = { light: block(":root"), dark: block(':root[data-theme="dark"]') };

const names = [
  "--color-sidebar-bg",
  "--color-sidebar-text",
  "--color-sidebar-text-muted",
  "--color-sidebar-item-hover-bg",
  "--color-sidebar-item-active-bg",
  "--color-sidebar-item-active-text",
  "--color-sidebar-item-active-indicator",
  "--color-sidebar-focus-ring",
  "--color-sidebar-divider",
];

describe.each(Object.entries(themes))("%s 화면의 사이드바 색", (_theme, tokens) => {
  const t = (name: string) => tokens[name] ?? "";

  test("토큰이 모두 있다", () => {
    expect(Object.keys(tokens).toSorted()).toEqual(names.toSorted());
  });

  test("글자는 바탕과 4.5:1 이상이다", () => {
    expect(contrast(t("--color-sidebar-text"), t("--color-sidebar-bg"))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrast(t("--color-sidebar-text-muted"), t("--color-sidebar-bg")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(t("--color-sidebar-text"), t("--color-sidebar-item-hover-bg")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(t("--color-sidebar-item-active-text"), t("--color-sidebar-item-active-bg")),
    ).toBeGreaterThanOrEqual(4.5);
  });

  test("포커스 링과 현재 항목 표시 막대는 3:1 이상이다", () => {
    expect(
      contrast(t("--color-sidebar-focus-ring"), t("--color-sidebar-bg")),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast(t("--color-sidebar-focus-ring"), t("--color-sidebar-item-hover-bg")),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast(t("--color-sidebar-item-active-indicator"), t("--color-sidebar-item-active-bg")),
    ).toBeGreaterThanOrEqual(3);
  });
});

test("CSS의 넓은 화면 기준과 서랍 코드의 기준이 같다", () => {
  expect(layoutCss).toContain(`@media ${WIDE_MEDIA_QUERY}`);
});
