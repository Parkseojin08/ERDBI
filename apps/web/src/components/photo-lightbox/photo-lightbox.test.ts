import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  isOnPhoto,
  LIGHTBOX_LOAD_ERROR,
  type LightboxEvent,
  nextLightbox,
} from "./photo-lightbox.ts";
import { EquipmentPhotoViewer } from "./photo-lightbox-view.tsx";

// 장비 사진 크게 보기(사용자 요청 2026-10-23). 테스트는 jsdom 없이 돈다:
// 여닫기·포커스 규칙은 nextLightbox, 사진 밖 판정은 isOnPhoto, 화면은 정적 렌더링과 CSS 원문으로 본다.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("./photo-lightbox.module.css");
const tokens = read("../../styles.css");
const view = read("./photo-lightbox-view.tsx");

function render(hasPhoto: boolean): string {
  return renderToStaticMarkup(
    createElement(EquipmentPhotoViewer, { id: "12", name: "노트북", hasPhoto }),
  );
}

function rule(source: string, selector: string, from = 0): string {
  const start = source.indexOf(`${selector} {`, from);
  if (start < 0) throw new Error(`${selector} 규칙이 없습니다`);
  return source.slice(start, source.indexOf("}", start));
}

describe("사진 버튼", () => {
  test("사진이 있으면 '사진 크게 보기' 버튼 안에 사진이 있고, 창은 닫혀 있다", () => {
    const html = render(true);
    expect(html).toMatch(/<button type="button"[^>]*aria-label="사진 크게 보기"/);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('alt="노트북 사진"');
    expect(html).toContain("<dialog class=");
    expect(html).toContain('aria-label="장비 사진 크게 보기"');
    expect(html).not.toMatch(/<dialog[^>]* open/);
    expect(html).toContain('aria-label="닫기"');
    // 처음 열기 전에는 큰 사진을 받지 않는다: 이미지는 버튼 안의 사진 1개뿐이다.
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  test("사진이 없으면 버튼도 창도 없고 '사진 없음' 칸 그대로다", () => {
    const html = render(false);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<dialog");
    expect(html).toContain("사진 없음");
  });

  test("버튼 커서는 확대 모양이다", () => {
    expect(rule(css, ".trigger")).toContain("cursor: zoom-in;");
  });
});

describe("여닫기와 포커스", () => {
  test("열면 닫기 버튼으로 포커스를 옮긴다", () => {
    expect(nextLightbox(false, "open")).toEqual({
      open: true,
      focusClose: true,
      focusTrigger: false,
    });
  });

  test.each<LightboxEvent>(["backdrop", "escape", "close-button"])(
    "%s이면 닫고 사진 버튼으로 포커스를 돌려준다",
    (event) => {
      expect(nextLightbox(true, event)).toEqual({
        open: false,
        focusClose: false,
        focusTrigger: true,
      });
    },
  );

  test("사진을 눌러서는 닫히지 않는다", () => {
    expect(nextLightbox(true, "photo")).toEqual({
      open: true,
      focusClose: false,
      focusTrigger: false,
    });
  });

  test.each<LightboxEvent>(["backdrop", "escape", "close-button", "photo"])(
    "닫힌 창에서 %s에는 아무것도 하지 않는다",
    (event) => {
      expect(nextLightbox(false, event)).toEqual({
        open: false,
        focusClose: false,
        focusTrigger: false,
      });
    },
  );

  test("화면 코드는 showModal로 열고, Esc는 같은 규칙으로 닫고, 열린 동안 문서 스크롤을 막는다", () => {
    expect(view).toContain("dialog.showModal()");
    expect(view).toContain('handle("escape")');
    expect(view).toContain('root.style.overflow = "hidden"');
  });
});

describe("사진 밖 판정", () => {
  // 화면 90% 칸 1000x500에 가로 2:1이 아닌 1:1 사진을 담으면 가운데 500x500만 사진이다.
  const box = { left: 100, top: 50, width: 1000, height: 500 };
  const square = { width: 800, height: 800 };

  test("사진 위를 누르면 사진이다", () => {
    expect(isOnPhoto(box, square, { x: 600, y: 300 })).toBe(true);
    expect(isOnPhoto(box, square, { x: 350, y: 50 })).toBe(true);
  });

  test("칸 안이어도 좌우 빈 자리는 사진 밖이다", () => {
    expect(isOnPhoto(box, square, { x: 300, y: 300 })).toBe(false);
    expect(isOnPhoto(box, square, { x: 900, y: 300 })).toBe(false);
  });

  test("아직 받지 못한 사진(원본 크기 0)은 사진 밖이다", () => {
    expect(isOnPhoto(box, { width: 0, height: 0 }, { x: 600, y: 300 })).toBe(false);
  });
});

describe("모양", () => {
  test("사진은 화면 90% 칸에 비율을 지켜 담는다", () => {
    const root = rule(tokens, ":root");
    expect(root).toContain("--lightbox-photo-max-inline: 90vw;");
    expect(root).toContain("--lightbox-photo-max-block: 90vh;");
    const photo = rule(css, ".photo");
    expect(photo).toContain("object-fit: contain;");
    expect(photo).toContain("inline-size: var(--lightbox-photo-max-inline);");
    expect(photo).toContain("block-size: var(--lightbox-photo-max-block);");
  });

  test("배경은 막 토큰(--color-scrim)이고 라이트·다크 모두 정의돼 있다", () => {
    expect(rule(css, ".dialog::backdrop")).toContain("background: var(--color-scrim);");
    expect(tokens.match(/--color-scrim:/g)?.length).toBeGreaterThanOrEqual(2);
  });

  test("페이드는 토큰 시간이고 동작 줄이기면 0이다", () => {
    expect(rule(tokens, ":root")).toContain("--duration-fade: 180ms;");
    const reduced = tokens.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(rule(tokens, ":root", reduced)).toContain("--duration-fade: 0ms;");
    expect(rule(css, ".dialog")).toContain("opacity var(--duration-fade)");
  });

  test("닫기 버튼은 24px 이상(컨트롤 토큰)이고 색·크기 값을 직접 쓰지 않는다", () => {
    const close = rule(css, ".close");
    expect(close).toContain("inline-size: var(--control-min-size);");
    expect(close).toContain("block-size: var(--control-min-size);");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\brgb\(|\b\d+(px|ms)\b/i);
  });

  test("사진을 불러오지 못하면 대체 문구를 보인다", () => {
    expect(view).toContain("onError={() => setFailed(true)}");
    expect(view).toContain("LIGHTBOX_LOAD_ERROR");
    expect(LIGHTBOX_LOAD_ERROR).toContain("사진을 불러오지 못했습니다");
  });
});
