import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { SignupForm } from "./signup-form.tsx";

// 가입 양식의 연락처 입력란 속성(전화번호 키패드, 예시). 오류 안내의 aria-describedby·role=alert는
// 제출 뒤에 생기므로 여기서는 보지 않는다(signup.test.ts가 안내 문구를 확인한다).
describe("가입 양식", () => {
  test("연락처 입력란은 inputmode=tel과 예시 placeholder를 가진다", () => {
    const html = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SignupForm)),
    );
    const contact = /<input[^>]*name="contact"[^>]*>/.exec(html)?.[0] ?? "";
    expect(contact).toContain('inputMode="tel"');
    expect(contact).toContain('placeholder="예: 010-1234-5678"');
    expect(contact).toContain('autoComplete="tel"');
    expect(contact).toContain('aria-invalid="false"');
    const name = /<input[^>]*name="name"[^>]*>/.exec(html)?.[0] ?? "";
    expect(name).not.toContain("inputMode");
  });
});
