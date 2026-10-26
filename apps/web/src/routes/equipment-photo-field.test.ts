import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// 장비 등록·수정의 사진 칸(사용자 결정 2026-10-26): "고른 사진 취소"를 파일 선택과 같은 줄에 둔다.
// 사진이 없으면 버튼을 숨기고, 버튼이 보이거나 숨어도 그 줄의 높이는 바뀌지 않는다. 좁은 화면에서는
// 파일 입력이 줄어들고 버튼은 같은 줄에 남는다. 테스트는 jsdom 없이 양식 원문과 CSS 원문으로 본다.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const form = read("./equipment-edit.tsx");
const layout = read("../components/ui/layout.module.css");
const styles = read("../styles.css");

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} 규칙이 없습니다`);
  return css.slice(start, css.indexOf("}", start));
}

/** 사진 칸(라벨부터 안내까지)의 원문. */
function photoField(): string {
  const start = form.indexOf("<div className={layout.labeledField}>");
  const end = form.indexOf('id="equipment-photo-error"', start);
  if (start < 0 || end < 0) throw new Error("사진 칸이 없습니다");
  return form.slice(start, end);
}

describe("고른 사진 취소는 파일 선택과 같은 줄에 있다", () => {
  test("파일 선택과 취소 버튼은 한 줄(controlRow) 안에 있고 버튼이 뒤라서 키보드 순서도 파일 선택 다음이다", () => {
    const field = photoField();
    const row = field.indexOf("<div className={layout.controlRow}>");
    const input = field.indexOf('type="file"');
    const button = field.indexOf("고른 사진 취소");
    const rowEnd = field.indexOf("</div>", row);
    expect(row).toBeGreaterThan(0);
    expect(input).toBeGreaterThan(row);
    expect(button).toBeGreaterThan(input);
    expect(button).toBeLessThan(rowEnd);
    expect(field).not.toContain("tabIndex");
  });

  test("사진이 없으면 버튼을 숨긴다(지금처럼 고른 사진이 있을 때만 그린다)", () => {
    const field = photoField();
    const condition = field.indexOf("{photo && (");
    expect(condition).toBeGreaterThan(field.indexOf('type="file"'));
    expect(condition).toBeLessThan(field.indexOf("고른 사진 취소"));
    // 예전처럼 세로 묶음에 따로 서는 버튼(selfStart)이 아니다.
    expect(form).not.toContain("layout.selfStart");
  });

  test("버튼은 라벨 밖에 있고, 라벨은 htmlFor로, 안내·오류는 aria-describedby로 파일 선택에 잇는다", () => {
    const field = photoField();
    expect(field).toContain('<label htmlFor="equipment-photo">');
    expect(field).toContain('id="equipment-photo"');
    const labelEnd = field.indexOf("</label>");
    expect(labelEnd).toBeLessThan(field.indexOf("<input"));
    expect(field).toContain('"equipment-photo-hint equipment-photo-error"');
    expect(field).toContain('<span id="equipment-photo-hint"');
    expect(form).toContain(
      '<span id="equipment-photo-error" className={feedback.fieldError} role="alert">',
    );
  });

  test("취소하면 사라진 버튼 대신 새 파일 선택에 초점을 둔다", () => {
    expect(form).toContain("focusPhotoInput.current = true;");
    expect(form).toContain("ref={attachPhotoInput}");
    expect(form).toContain("element.focus();");
  });
});

describe("줄 높이는 버튼이 있든 없든 같고 좁은 화면에서도 한 줄이다", () => {
  test("줄을 바꾸지 않고 파일 입력이 줄어들며 버튼은 글자 길이를 지킨다", () => {
    const row = rule(layout, ".controlRow");
    expect(row).toContain("display: flex;");
    expect(row).not.toContain("flex-wrap");
    expect(row).toContain("min-inline-size: 0;");
    const input = rule(layout, ".controlRow > input");
    expect(input).toContain("flex: 1 1 auto;");
    expect(input).toContain("min-inline-size: 0;");
    const button = rule(layout, ".controlRow > button");
    expect(button).toContain("flex: none;");
    expect(button).toContain("white-space: nowrap;");
  });

  test("버튼은 위아래 여백 없이 입력란 높이로 늘어나 줄 높이를 키우지 않고, 입력란 최소 높이가 대상 크기(24px)를 넘는다", () => {
    expect(rule(layout, ".controlRow")).toContain("align-items: stretch;");
    const button = rule(layout, ".controlRow > button");
    expect(button).toContain("min-block-size: 0;");
    expect(button).toContain("padding-block: 0;");
    expect(rule(styles, "input,\ntextarea,\nselect")).toContain(
      "min-block-size: var(--control-min-size);",
    );
    const px = (name: string) => Number(styles.match(new RegExp(`${name}: (\\d+)px;`))?.[1]);
    expect(px("--control-min-size")).toBeGreaterThanOrEqual(px("--target-min-size"));
    expect(px("--target-min-size")).toBeGreaterThanOrEqual(24);
  });

  test("새 규칙은 토큰만 쓴다", () => {
    for (const selector of [
      ".labeledField",
      ".controlRow",
      ".controlRow > input",
      ".controlRow > button",
    ]) {
      expect(rule(layout, selector)).not.toMatch(/\d+px|#[0-9a-f]{3,6}\b/);
    }
    expect(form).not.toContain("style=");
  });
});
