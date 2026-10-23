import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { RentalRequest } from "../lib/api-schema.ts";
import { RequestTable } from "./request-list.tsx";

// 신청 목록 표의 부서 열. 관리자 표에만 신청자 다음 열로 두고, 대여자 표에는 두지 않는다.

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, className }: { children?: ReactNode; className?: string }) =>
      createElement("a", { className }, children),
  };
});

const department = "장비관리팀 연구개발본부 시험장비 운영 파트";

const item: RentalRequest = {
  id: "7",
  equipment: { id: "3", name: "노트북" },
  reason: "출장 발표",
  status: "REQUESTED",
  requester: {
    name: "홍길동",
    department,
    contact: "010-0000-0000",
    address: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  },
  pending: false,
};

function render(isAdmin: boolean): string {
  return renderToStaticMarkup(
    createElement(RequestTable, { items: [item], isAdmin, caption: "신청 목록" }),
  );
}

function headers(html: string): string[] {
  return [...html.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((match) => match[1] ?? "");
}

describe("신청 목록 부서 열", () => {
  test("관리자 표에는 신청자 다음에 부서 열이 있고 값과 전체 값 title이 있다", () => {
    const html = render(true);
    expect(headers(html)).toEqual(["장비", "상태", "신청 사유", "신청자", "부서", "지갑 주소"]);
    expect(html).toContain(`title="${department}"`);
    expect(html).toContain(`>${department}</span>`);
    // 좁은 화면 카드형에서 값 앞에 붙는 이름표
    expect(html).toMatch(/<span[^>]*>부서<\/span>/);
  });

  test("대여자 표에는 부서 열과 값이 없다", () => {
    const html = render(false);
    expect(headers(html)).toEqual(["장비", "상태", "신청 사유"]);
    expect(html).not.toContain("부서");
    expect(html).not.toContain(department);
  });
});
