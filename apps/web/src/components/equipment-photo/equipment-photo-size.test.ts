import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// 장비 목록 사진 칸 크기(사용자 요청 2026-10-23): 넓은 화면 64px, 좁은 화면(카드형) 56px.
// 크기는 styles.css의 토큰으로만 정하고, 사진 칸과 카드형 제목 칸이 같은 토큰을 쓰는지 본다.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const styles = read("../../styles.css");
const photo = read("./equipment-photo.module.css");
const table = read("../ui/table.module.css");

function rule(css: string, selector: string, from = 0): string {
  const start = css.indexOf(`${selector} {`, from);
  if (start < 0) throw new Error(`${selector} 규칙이 없습니다`);
  return css.slice(start, css.indexOf("}", start));
}

describe("장비 목록 사진 크기", () => {
  test("크기 토큰: 넓은 화면 64px, 좁은 화면 56px", () => {
    const root = rule(styles, ":root");
    expect(root).toContain("--thumb-size-list: 64px;");
    expect(root).toContain("--thumb-size-list-sm: 56px;");
  });

  test("기본(좁은 화면)은 56px 토큰, 768px 이상은 64px 토큰이다", () => {
    const base = rule(photo, ".thumb");
    expect(base).toContain("inline-size: var(--thumb-size-list-sm);");
    expect(base).toContain("block-size: var(--thumb-size-list-sm);");

    const media = photo.indexOf("@media (min-width: 768px)");
    expect(media).toBeGreaterThan(0);
    const wide = rule(photo, ".thumb", media);
    expect(wide).toContain("inline-size: var(--thumb-size-list);");
    expect(wide).toContain("block-size: var(--thumb-size-list);");
  });

  test("사진은 칸을 채우고(cover) 크기 값을 직접 쓰지 않는다", () => {
    expect(rule(photo, ".photo")).toContain("object-fit: cover;");
    expect(rule(photo, ".photo")).toContain("border-radius: var(--radius-md);");
    // 화면 폭 조건(@media)의 경계값만 px로 쓴다.
    expect(photo.replace(/@media[^{]*/g, "")).not.toMatch(/\b\d+px\b/);
  });

  test("카드형의 제목 칸 폭은 좁은 화면 사진 토큰으로 뺀다", () => {
    expect(table).toContain("calc(100% - var(--thumb-size-list-sm) - var(--space-3))");
    expect(`${styles}${photo}${table}`).not.toContain("--photo-thumb-size");
  });
});
