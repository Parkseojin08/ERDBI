import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { HistoryTable } from "@/features/requests/history-table.tsx";
import { statusLabels } from "@/features/requests/status/status.ts";
import type { BadgeHistoryItem } from "@/lib/api-schema.ts";
import { BadgeRows } from "./request-detail.tsx";

// 신청 상세의 대여권 행과 이력 표. 상태 이름은 상태 행에만 두고, 해시·주소는 자르지 않는다.

describe("신청 상세 대여권 행", () => {
  test.each(["ISSUED", "RENTED", "RETURNED"] as const)(
    "%s 배지도 상태 이름 없이 배지 번호만 보인다(상태 행과 겹치지 않는다)",
    (status) => {
      const html = renderToStaticMarkup(
        createElement(BadgeRows, {
          badge: { id: "9", status, mismatch: false, mismatchReasons: [] },
        }),
      );
      expect(html).toContain("배지 9");
      expect(html).not.toContain(statusLabels[status]);
    },
  );
});

describe("이력 표의 해시", () => {
  const item: BadgeHistoryItem = {
    badgeId: "9",
    type: "ISSUED",
    signer: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    blockTime: "2026-10-23T09:13:36.000Z",
    txHash: "0x83fceb1c7d21e89ba25cab47c6019be7e54096048ef3e5a0c44e4a1b2c3d4e5f",
  };

  test("트랜잭션 해시와 서명자 주소를 말줄임 없이 줄바꿈 칸에 그대로 보인다", () => {
    const html = renderToStaticMarkup(
      createElement(HistoryTable, { items: [item], caption: "이력" }),
    );
    expect(html).toContain(item.txHash);
    expect(html).toContain(item.signer);
    // 말줄임 칸(clip)이 아니라 줄바꿈 칸(wrapAll)에 둔다.
    expect(html).not.toMatch(/class="[^"]*clip[^"]*"/);
    expect(html).toMatch(/class="[^"]*wrapAll[^"]*"/);
  });
});
