import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { Statistics as StatisticsData } from "../../lib/api-schema.ts";
import { STATISTICS_PENDING_NOTICE, Statistics } from "./statistics.tsx";

// 통계 화면의 처리 중 안내와 배치(숫자 칸·표를 한 묶음에 둔다).

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, className }: { children?: ReactNode; className?: string }) =>
      createElement("a", { className }, children),
  };
});

function render(data: StatisticsData): string {
  const client = new QueryClient();
  client.setQueryData(["statistics"], data);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(Statistics)),
  );
}

const data: StatisticsData = {
  equipment: [{ equipmentId: "1", equipmentName: "노트북", issuedCount: 2, rented: true }],
  requests: { REQUESTED: 5, ISSUED: 3, RENTED: 3, RETURNED: 2 },
  syncPending: false,
};

describe("통계 처리 중 안내", () => {
  test("반영 대기가 있으면 모호한 '전체 처리 중' 대신 건수가 반영 전일 수 있다고 안내한다", () => {
    const html = render({ ...data, syncPending: true });
    expect(html).toContain(STATISTICS_PENDING_NOTICE);
    expect(html).not.toContain("전체 처리 중");
    expect(STATISTICS_PENDING_NOTICE).toContain("처리 중");
    expect(STATISTICS_PENDING_NOTICE).toContain("반영");
  });

  test("반영 대기가 없으면 안내가 없다", () => {
    expect(render(data)).not.toContain(STATISTICS_PENDING_NOTICE);
  });
});

describe("통계 배치", () => {
  test("숫자 칸과 장비별 표를 나란히 놓는 묶음 안에 둔다", () => {
    const html = render(data);
    expect(html).toMatch(/<div class="[^"]*columns[^"]*">/);
    expect(html).toContain("장비별 발급 건수");
    expect(html).toContain("노트북");
  });
});
