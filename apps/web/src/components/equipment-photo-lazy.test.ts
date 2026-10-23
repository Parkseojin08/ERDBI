import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { EquipmentPhoto } from "./equipment-photo.tsx";

// 목록 행 사진(thumb)만 지연 로딩한다(loading="lazy", decoding="async"). 상세의 큰 사진은 바로 받는다.

function render(size: "thumb" | "small" | "large"): string {
  return renderToStaticMarkup(
    createElement(EquipmentPhoto, { id: "12", name: "노트북", hasPhoto: true, size }),
  );
}

describe("장비 사진 지연 로딩", () => {
  test("목록 사진은 loading=lazy, decoding=async이고 대체 텍스트는 그대로다", () => {
    const html = render("thumb");
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('alt="노트북 사진"');
  });

  test.each(["large", "small"] as const)("%s 사진에는 지연 로딩 속성이 없다", (size) => {
    const html = render(size);
    expect(html).toContain("<img");
    expect(html).not.toContain("loading=");
    expect(html).not.toContain("decoding=");
  });
});
