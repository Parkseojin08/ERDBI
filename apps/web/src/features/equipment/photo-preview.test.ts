import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import photoStyles from "../../components/equipment-photo.module.css";
import { SelectedPhotoPreview } from "../../components/equipment-photo.tsx";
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

// 장비 등록·수정의 사진 미리보기(사용자 요청 2026-10-26). 테스트는 jsdom 없이 돈다:
// 주소 만들기·해제는 openPhotoPreview를 useEffect 순서(정리 → 새 효과)대로 불러 보고,
// 화면은 정적 렌더링과 양식 원문으로 본다.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const form = read("../../routes/equipment-edit.tsx");
const css = read("../../components/equipment-photo.module.css");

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

function render(src: string) {
  return renderToStaticMarkup(
    createElement(SelectedPhotoPreview, { src, caption: "등록을 누르면 이 사진을 함께 올립니다." }),
  );
}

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

  test("사진 크기는 상세·수정의 큰 사진과 같은 클래스이고 묶음은 토큰만 쓴다", () => {
    expect(render("blob:preview-1")).toContain(
      `<img class="${photoStyles.photo} ${photoStyles.large}" src="blob:preview-1"`,
    );
    const start = css.indexOf(".preview {");
    expect(start).toBeGreaterThan(0);
    const rule = css.slice(start, css.indexOf("}", start));
    expect(rule).toContain("gap: var(--space-2);");
    expect(rule).toContain("margin: 0;");
    expect(rule).not.toMatch(/\d+px/);
  });

  test("양식은 장비명 입력란 위에 미리보기를 두고, 수정 화면의 현재 사진은 그대로 둔다", () => {
    const preview = form.indexOf("<SelectedPhotoPreview");
    const name = form.indexOf("장비명\n");
    const currentPhoto = form.indexOf("현재 사진</span>");
    expect(preview).toBeGreaterThan(0);
    expect(preview).toBeLessThan(name);
    expect(currentPhoto).toBeGreaterThan(name);
    expect(form).toContain("usePhotoPreviewUrl(previewFile(photo, errors.photo))");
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

  test("미리보기 중에 거부되면 그 주소를 해제하고 미리보기를 거둔다", () => {
    const fake = fakeUrls();
    const effect = effectRunner(fake.urls);
    expect(effect.run(previewFile(jpeg, undefined))).toBe("blob:preview-1");
    expect(effect.run(previewFile(jpeg, "사진 파일이 너무 큽니다. 더 작은 파일을 고르세요."))).toBe(
      null,
    );
    expect(fake.revoked).toEqual(["blob:preview-1"]);
    expect(fake.live()).toEqual([]);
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
