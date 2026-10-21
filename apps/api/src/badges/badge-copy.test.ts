import type { BadgeRow, LowercaseAddress } from "@erbdi/shared";
import { describe, expect, test } from "vitest";
import type { BadgeView } from "../infra/chain/chain.service.ts";
import { isBadgeCopyStale } from "./badge-copy.ts";

const RENTER = "0x90f79bf6eb2c4f870365e785982e1f101e93b906" as LowercaseAddress;
const OTHER = "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65" as LowercaseAddress;

const VIEW: BadgeView = { requestId: "11", equipmentId: "3", renter: RENTER, status: 2 };

const COPY: BadgeRow = {
  id: "7",
  requestId: "11",
  equipmentId: "3",
  borrowerAddress: RENTER,
  status: "RENTED",
  issuedAt: null,
  receivedAt: null,
  returnedAt: null,
  issuerAddress: null,
};

describe("isBadgeCopyStale", () => {
  test("네 필드가 모두 같으면 처리 중이 아니다", () => {
    expect(isBadgeCopyStale(COPY, VIEW, "RENTED")).toBe(false);
  });

  test("사본이 없으면 처리 중이다", () => {
    expect(isBadgeCopyStale(null, VIEW, "RENTED")).toBe(true);
  });

  test.each([
    ["상태", { status: "ISSUED" as const }],
    ["신청", { requestId: "12" }],
    ["장비", { equipmentId: "4" }],
    ["대여자", { borrowerAddress: OTHER }],
  ])("%s만 달라도 처리 중이다", (_, diff) => {
    expect(isBadgeCopyStale({ ...COPY, ...diff }, VIEW, "RENTED")).toBe(true);
  });
});
