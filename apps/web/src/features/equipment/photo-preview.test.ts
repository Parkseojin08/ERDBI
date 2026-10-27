import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import photoStyles from "../../components/equipment-photo/equipment-photo.module.css";
import {
  EMPTY_PREVIEW_CAPTION,
  SelectedPhotoPreview,
} from "../../components/equipment-photo/equipment-photo.tsx";
import { ApiError } from "../../lib/api-client.ts";
import type { ErrorCode } from "../../lib/api-schema.ts";
import { createEquipment } from "./equipment-form.ts";
import {
  type ObjectUrls,
  openPhotoPreview,
  type PhotoPreview,
  previewFile,
  previewUrlFor,
} from "./photo-preview.ts";

// 장비 등록·수정의 사진 미리보기(사용자 요청 2026-10-26). 사진을 고르기 전에도 같은 크기의 빈 칸을 둔다
// (같은 날 사용자 요청: 고르는 순간 양식 높이가 바뀌지 않게). 테스트는 jsdom 없이 돈다:
// 주소 만들기·해제는 openPhotoPreview를 useEffect 순서(정리 → 새 효과)대로 불러 보고,
// 화면은 정적 렌더링과 양식 원문으로 본다.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const form = read("../../routes/equipment-edit.tsx");
const css = read("../../components/equipment-photo/equipment-photo.module.css");
const tokens = read("../../styles.css");

/** 만든 주소와 해제한 주소를 기록하는 가짜 URL. */
function fakeUrls() {
  const created: Blob[] = [];
  const revoked: string[] = [];
  const urls: ObjectUrls = {
    createObjectURL(file) {
      created.push(file);
      return `blob:preview-${created.length}`;
    },
    revokeObjectURL(url) {
      revoked.push(url);
    },
  };
  const live = () =>
    created.map((_, index) => `blob:preview-${index + 1}`).filter((url) => !revoked.includes(url));
  return { urls, created, revoked, live };
}

/** useEffect가 file이 바뀔 때마다 하는 일: 앞 효과를 정리하고 새 효과를 돌린다. */
function effectRunner(urls: ObjectUrls) {
  let state: PhotoPreview | null = null;
  let cleanup: (() => void) | null = null;
  const show = (preview: PhotoPreview | null) => {
    state = preview;
  };
  return {
    run(file: File | null) {
      cleanup?.();
      cleanup = openPhotoPreview(file, show, urls);
      return previewUrlFor(state, file);
    },
    unmount() {
      cleanup?.();
      cleanup = null;
    },
  };
}

const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" });
const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "b.png", { type: "image/png" });

function render(src: string | null) {
  return renderToStaticMarkup(
    createElement(SelectedPhotoPreview, { src, caption: "등록을 누르면 이 사진을 함께 올립니다." }),
  );
}

/** 미리보기 칸(사진이나 빈 칸을 담는 틀)의 여는 태그. */
function frameTag(html: string): string {
  const tag = html.match(/<div class="[^"]*">/)?.[0];
  if (!tag) throw new Error("미리보기 칸이 없습니다");
  return tag;
}

/** CSS 모듈에서 한 규칙의 본문. */
function cssRule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} 규칙이 없습니다`);
  return css.slice(start, css.indexOf("}", start));
}

const emptyFrame = render(null);

describe("사진을 고르기 전에도 같은 크기의 빈 미리보기 칸이 있다", () => {
  test("처음에는 점선 X자와 '사진 미리보기' 글자가 있는 빈 칸이고 사진은 없다", () => {
    expect(emptyFrame).toContain(`<figure class="${photoStyles.preview}">`);
    expect(frameTag(emptyFrame)).toBe(`<div class="${photoStyles.previewFrame}">`);
    expect(emptyFrame).not.toContain("<img");
    expect(emptyFrame.match(/<line /g)).toHaveLength(2);
    expect(emptyFrame).toContain('preserveAspectRatio="none"');
    expect(emptyFrame.match(/vector-effect="non-scaling-stroke"/g)).toHaveLength(2);
    expect(emptyFrame).toContain(`<span class="${photoStyles.previewLabel}">사진 미리보기</span>`);
    expect(emptyFrame).toContain(EMPTY_PREVIEW_CAPTION);
  });

  test("대각선(SVG)은 보조 기술에 숨기고 글자는 한 번만 읽힌다", () => {
    const svg = emptyFrame.match(/<svg[^>]*>/)?.[0] ?? "";
    expect(svg).toContain(`class="${photoStyles.previewLines}"`);
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain('focusable="false"');
    expect(emptyFrame.match(/사진 미리보기/g)).toHaveLength(1);
    expect(emptyFrame).not.toContain("aria-label");
    expect(emptyFrame).not.toContain("<title");
  });

  test("사진을 고르면 같은 칸 안에서 사진으로 바뀌고 칸의 크기 클래스는 같다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    const url = effect.run(previewFile(jpeg, undefined));
    const html = render(url);
    expect(frameTag(html)).toBe(frameTag(emptyFrame));
    expect(html).toContain(
      `<div class="${photoStyles.previewFrame}"><img class="${photoStyles.previewPhoto}" src="blob:preview-1" alt="선택한 사진 미리보기"/>`,
    );
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("사진 미리보기</span>");
    expect(html).not.toContain(EMPTY_PREVIEW_CAPTION);
  });

  test("고른 사진을 지우면 처음과 같은 빈 칸으로 돌아간다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    expect(render(effect.run(jpeg))).toContain("<img");
    expect(render(effect.run(null))).toBe(emptyFrame);
    expect(fake.live()).toEqual([]);
  });

  test("칸은 고정 비율이고 사진은 칸 안에 비율대로(contain) 들어가며 값은 토큰만 쓴다", () => {
    const frame = cssRule(".previewFrame");
    expect(frame).toContain("aspect-ratio: var(--photo-preview-ratio);");
    expect(frame).toContain("inline-size: 100%;");
    expect(frame).toContain("max-inline-size: var(--photo-large-max);");
    expect(frame).toContain("border-radius: var(--radius-lg);");
    expect(frame).toContain("overflow: hidden;");
    const photo = cssRule(".previewPhoto");
    expect(photo).toContain("position: absolute;");
    expect(photo).toContain("object-fit: contain;");
    expect(cssRule(".previewLines")).toContain("color: var(--color-accent);");
    expect(cssRule(".previewLines line")).toContain("stroke-dasharray: var(--photo-preview-dash);");
    // 안내 줄도 높이를 남겨 두어 사진을 고르기 전후 장비명 입력란 위치가 같다.
    expect(cssRule(".previewCaption")).toContain(
      "min-block-size: var(--photo-preview-caption-min);",
    );
    for (const selector of [
      ".preview",
      ".previewFrame",
      ".previewLines",
      ".previewLines line",
      ".previewLabel",
      ".previewPhoto",
      ".previewCaption",
    ]) {
      expect(cssRule(selector)).not.toMatch(/\d+px|#[0-9a-f]{3,6}\b/);
    }
    for (const token of [
      "--photo-preview-ratio: 16 / 10;",
      "--photo-preview-line-width: 2px;",
      "--photo-preview-dash: 8px 6px;",
      "--photo-preview-line-inset: var(--space-4);",
      "--photo-preview-caption-min: 2lh;",
    ]) {
      expect(tokens).toContain(token);
    }
  });
});

describe("사진을 고르면 미리보기가 생긴다", () => {
  test("고른 파일로 브라우저 안 주소를 하나 만든다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    expect(effect.run(previewFile(jpeg, undefined))).toBe("blob:preview-1");
    expect(fake.created).toEqual([jpeg]);
    expect(fake.revoked).toEqual([]);
  });

  test("미리보기는 그 주소의 사진과 대체 글자, 아직 올리지 않았다는 안내다", () => {
    const html = render("blob:preview-1");
    expect(html).toContain(`<figure class="${photoStyles.preview}">`);
    expect(html).toContain('src="blob:preview-1"');
    expect(html).toContain('alt="선택한 사진 미리보기"');
    expect(html).toContain("<figcaption");
    expect(html).toContain("등록을 누르면 이 사진을 함께 올립니다.");
  });

  test("묶음은 사진 칸과 안내 줄을 토큰 간격으로 쌓는다", () => {
    const rule = cssRule(".preview");
    expect(rule).toContain("gap: var(--space-2);");
    expect(rule).toContain("margin: 0;");
    expect(rule).not.toMatch(/\d+px/);
  });

  test("양식은 장비명 입력란 위에 미리보기 칸을 늘 두고, 수정 화면의 현재 사진은 그대로 둔다", () => {
    const preview = form.indexOf("<SelectedPhotoPreview");
    const name = form.indexOf("장비명\n");
    const currentPhoto = form.indexOf("현재 사진</span>");
    expect(preview).toBeGreaterThan(0);
    expect(preview).toBeLessThan(name);
    expect(currentPhoto).toBeGreaterThan(name);
    expect(form).toContain("usePhotoPreviewUrl(previewFile(photo, errors.photo))");
    // 사진이 없을 때도 칸을 그린다(빈 칸). 사진이 있을 때만 그리면 고르는 순간 양식이 밀린다.
    expect(form).toContain("src={previewUrl}");
    expect(form).not.toContain("{previewUrl && (");
    expect(form).not.toContain("style=");
  });
});

describe("잘못된 파일이면 미리보기가 없다", () => {
  test.each<[ErrorCode, number]>([
    ["photo-type-unsupported", 415],
    ["photo-too-large", 413],
  ])("API가 %s로 거부하면 기존 안내를 두고 미리 볼 파일이 없다", async (code, status) => {
    const api = {
      createEquipment: async () => {
        throw new ApiError({
          type: `urn:erbdi:problem:${code}`,
          title: code,
          status,
          instance: "/api/equipment",
          code,
        });
      },
    };
    const result = await createEquipment(api, { name: "노트북", photo: jpeg });
    if (result.kind !== "invalid") throw new Error("사진 거부가 입력 오류가 아닙니다");
    expect(result.errors.photo).toBeTruthy();
    expect(previewFile(jpeg, result.errors.photo)).toBeNull();

    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    expect(effect.run(previewFile(jpeg, result.errors.photo))).toBeNull();
    expect(fake.created).toEqual([]);
  });

  test("미리보기 중에 거부되면 그 주소를 해제하고 빈 칸으로 돌아간다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    expect(effect.run(previewFile(jpeg, undefined))).toBe("blob:preview-1");
    const rejected = effect.run(
      previewFile(jpeg, "사진 파일이 너무 큽니다. 더 작은 파일을 고르세요."),
    );
    expect(rejected).toBeNull();
    expect(fake.revoked).toEqual(["blob:preview-1"]);
    expect(fake.live()).toEqual([]);
    expect(render(rejected)).toBe(emptyFrame);
  });

  test("파일을 고르지 않았으면 미리보기가 없다", () => {
    expect(previewFile(null, undefined)).toBeNull();
    expect(previewUrlFor(null, null)).toBeNull();
  });
});

describe("파일을 바꾸면 이전 주소를 해제한다", () => {
  test("다른 파일을 고르면 앞 주소를 해제한 뒤 새 주소를 만든다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    effect.run(jpeg);
    expect(effect.run(png)).toBe("blob:preview-2");
    expect(fake.created).toEqual([jpeg, png]);
    expect(fake.revoked).toEqual(["blob:preview-1"]);
    expect(fake.live()).toEqual(["blob:preview-2"]);
  });

  test("선택을 지우면 주소를 해제하고, 화면을 떠나면 남은 주소를 해제한다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    effect.run(jpeg);
    expect(effect.run(null)).toBeNull();
    expect(fake.revoked).toEqual(["blob:preview-1"]);

    effect.run(png);
    effect.unmount();
    expect(fake.revoked).toEqual(["blob:preview-1", "blob:preview-2"]);
    expect(fake.live()).toEqual([]);
  });

  test("개발 모드의 효과 두 번 실행(StrictMode)에도 주소가 하나만 남는다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    effect.run(jpeg);
    effect.unmount();
    expect(effect.run(jpeg)).toBe("blob:preview-2");
    expect(fake.live()).toEqual(["blob:preview-2"]);
  });

  test("파일이 바뀐 직후 효과가 돌기 전에는 앞 파일의 주소를 그리지 않는다", () => {
    const stale: PhotoPreview = { file: jpeg, url: "blob:preview-1" };
    expect(previewUrlFor(stale, png)).toBeNull();
    expect(previewUrlFor(stale, null)).toBeNull();
    expect(previewUrlFor(stale, jpeg)).toBe("blob:preview-1");
  });
});
