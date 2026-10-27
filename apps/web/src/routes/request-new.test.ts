import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { apiErrorMessages } from "@/lib/error-messages.ts";
import { RequestFormError } from "./request-new.tsx";

// 신청 폼 오류 문구. request-in-progress(409)일 때만 내 신청 목록 링크를 붙인다.

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, to }: { children?: ReactNode; to?: string }) =>
      createElement("a", { href: to }, children),
  };
});

describe("신청 폼 오류 문구", () => {
  test("진행 중인 신청 오류는 확정 문구와 내 신청 목록 링크를 alert로 보여 준다", () => {
    const message = apiErrorMessages["request-in-progress"];
    expect(message).toBe("이 장비에 진행 중인 신청이 있습니다. 반납이 끝난 뒤 다시 신청하세요.");
    const html = renderToStaticMarkup(
      createElement(RequestFormError, { message, showRequestsLink: true }),
    );
    expect(html).toMatch(/^<p [^>]*role="alert"/);
    expect(html).toContain(message);
    expect(html).toContain('<a href="/requests">내 신청 보기</a>');
  });

  test("그 밖의 오류에는 링크를 붙이지 않는다", () => {
    const html = renderToStaticMarkup(
      createElement(RequestFormError, {
        message: apiErrorMessages["equipment-unavailable"],
        showRequestsLink: false,
      }),
    );
    expect(html).toContain(apiErrorMessages["equipment-unavailable"]);
    expect(html).not.toContain("<a");
  });
});
