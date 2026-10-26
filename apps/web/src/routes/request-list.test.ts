import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { RENTER_OPTIONS_QUERY_KEY } from "../features/requests/renters.ts";
import type { RentalRequest, UserSummary } from "../lib/api-schema.ts";
import { RequestFilterBar, RequestTable } from "./request-list.tsx";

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

// 신청 목록 도구 줄의 부서 select(관리자만). 옵션은 대상자 select와 같은 GET /api/users 결과로 만든다.

const users: UserSummary[] = [
  { id: "0199d4f0-0000-7000-8000-000000000001", name: "가", department: "연구팀" },
  { id: "0199d4f0-0000-7000-8000-000000000002", name: "나", department: " 개발팀 " },
  { id: "0199d4f0-0000-7000-8000-000000000003", name: "다", department: "개발팀" },
  { id: "0199d4f0-0000-7000-8000-000000000004", name: "라", department: "총무팀" },
];

function renderFilterBar(
  props: { isAdmin: boolean; department?: string },
  seed: UserSummary[] | null = users,
): string {
  const client = new QueryClient();
  if (seed) client.setQueryData(RENTER_OPTIONS_QUERY_KEY, seed);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(RequestFilterBar, {
        isAdmin: props.isAdmin,
        status: undefined,
        renterId: undefined,
        department: props.department,
        onChange: () => {},
      }),
    ),
  );
}

/** label 글자로 select를 찾아 option 글자를 차례로 돌려준다. */
function selectOptions(html: string, label: string): string[] | null {
  const match = html.match(new RegExp(`<label[^>]*>${label}<select([^>]*)>(.*?)</select></label>`));
  if (!match) return null;
  return [...(match[2] ?? "").matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1] ?? "");
}

describe("신청 목록 부서 select", () => {
  test("관리자 도구 줄에는 상태·대상자 다음에 부서 select가 있고 label로 연결된다", () => {
    const html = renderFilterBar({ isAdmin: true });
    const labels = [...html.matchAll(/<label[^>]*>([^<]+)<select/g)].map((m) => m[1]);
    expect(labels).toEqual(["상태", "대상자", "부서"]);
    // select가 label 안에 있어 이름이 연결된다(접근 가능한 이름 = 부서).
    expect(html).toMatch(/<label[^>]*>부서<select name="department"/);
  });

  test("옵션은 전체 다음에 공백 정리·중복 제거·가나다순 부서다", () => {
    const html = renderFilterBar({ isAdmin: true });
    expect(selectOptions(html, "부서")).toEqual(["전체", "개발팀", "연구팀", "총무팀"]);
  });

  test("기본값은 전체(값 없음)다", () => {
    const html = renderFilterBar({ isAdmin: true });
    expect(html).toMatch(/<option value="" selected="">전체<\/option><option value="개발팀">/);
  });

  test("주소로 고른 부서가 선택되고, 목록에 없는 부서면 옵션으로 더한다", () => {
    expect(renderFilterBar({ isAdmin: true, department: "연구팀" })).toContain(
      '<option value="연구팀" selected="">연구팀</option>',
    );
    const missing = renderFilterBar({ isAdmin: true, department: "없는 부서" });
    expect(selectOptions(missing, "부서")).toEqual([
      "전체",
      "없는 부서",
      "개발팀",
      "연구팀",
      "총무팀",
    ]);
    expect(missing).toContain('<option value="없는 부서" selected="">없는 부서</option>');
  });

  test("사용자 목록을 불러오는 중이면 전체만 두고 안내를 한 번만 보인다", () => {
    const html = renderFilterBar({ isAdmin: true }, null);
    expect(selectOptions(html, "부서")).toEqual(["전체"]);
    expect(html.match(/목록을 불러오는 중입니다/g)).toHaveLength(1);
  });

  test("대여자 도구 줄에는 부서·대상자 select가 없다", () => {
    const html = renderFilterBar({ isAdmin: false, department: "연구팀" });
    expect(selectOptions(html, "상태")).not.toBeNull();
    expect(selectOptions(html, "부서")).toBeNull();
    expect(selectOptions(html, "대상자")).toBeNull();
    expect(html).not.toContain("부서");
    expect(html).not.toContain("연구팀");
  });
});

describe("신청 목록 신청자 칸과 사유 칸", () => {
  test("관리자 표의 신청자 칸은 이름과 연락처를 가운뎃점 없이 따로 둔다", () => {
    const html = render(true);
    expect(html).toContain("<span>홍길동</span>");
    expect(html).toMatch(/<span class="[^"]*nowrap[^"]*">010-0000-0000<\/span>/);
    expect(html).not.toContain("홍길동 ·");
  });

  test("대여자 표의 사유 칸은 넓은 사유 칸이고 전체 사유를 title로 둔다", () => {
    const html = render(false);
    expect(html).toMatch(/<td class="[^"]*reasonWide[^"]*">/);
    expect(html).toContain(`title="${item.reason}"`);
  });

  test("관리자 표의 사유 칸은 열이 많아 기본 넓이를 쓴다", () => {
    expect(render(true)).not.toContain("reasonWide");
  });
});
