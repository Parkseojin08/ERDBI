import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// 본문 면(페이지 머리, 도구 줄, 목록 표, 위험 절)의 색 조합이 밝은 화면·어두운 화면 모두에서
// 글자 4.5:1, 포커스 링·현재 쪽 표시 3:1 이상인지 검사한다.

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function block(selector: string): Record<string, string> {
  const start = styles.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} 블록이 없습니다`);
  const body = styles.slice(start, styles.indexOf("\n}", start));
  const tokens: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/(--color-[a-z-]+):\s*(#[0-9a-f]{6});/g)) {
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

describe.each(Object.entries(themes))("%s 화면의 본문 색", (_theme, tokens) => {
  const t = (name: string) => {
    const value = tokens[name];
    if (!value) throw new Error(`${name} 토큰이 없습니다`);
    return value;
  };

  test("새 본문 토큰이 모두 있다", () => {
    for (const name of [
      "--color-surface-table-head",
      "--color-surface-row-hover",
      "--color-border-table-head",
      "--color-surface-danger-soft",
    ]) {
      expect(tokens[name]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  test.each([
    ["열 머리 글자", "--color-text-secondary", "--color-surface-table-head"],
    ["마우스 올린 행의 본문 글자", "--color-text-primary", "--color-surface-row-hover"],
    ["마우스 올린 행의 흐린 글자", "--color-text-secondary", "--color-surface-row-hover"],
    ["마우스 올린 행의 링크", "--color-text-link", "--color-surface-row-hover"],
    ["위험 절의 위험 글자", "--color-danger", "--color-surface-danger-soft"],
    ["위험 절의 흐린 글자", "--color-text-secondary", "--color-surface-danger-soft"],
    ["가벼운 버튼(마우스 올림)의 글자", "--color-text-primary", "--color-surface-inset"],
    ["현재 쪽 번호 글자", "--color-text-on-accent", "--color-accent"],
    ["사진 미리보기 빈 칸의 글자", "--color-text-secondary", "--color-surface-inset"],
  ])("%s는 4.5:1 이상이다", (_label, fg, bg) => {
    expect(contrast(t(fg), t(bg))).toBeGreaterThanOrEqual(4.5);
  });

  test.each([
    ["마우스 올린 행 위 포커스 링", "--color-focus-ring", "--color-surface-row-hover"],
    ["열 머리 위 포커스 링", "--color-focus-ring", "--color-surface-table-head"],
    ["현재 쪽 표시와 면", "--color-accent", "--color-surface-card"],
    ["사진 미리보기 빈 칸의 점선", "--color-accent", "--color-surface-inset"],
    ["사진 미리보기 칸의 테두리와 면", "--color-border-control", "--color-surface-card"],
  ])("%s는 3:1 이상이다", (_label, fg, bg) => {
    expect(contrast(t(fg), t(bg))).toBeGreaterThanOrEqual(3);
  });
});
