import { describe, expect, test } from "vitest";
import type { RentalRequestDetail } from "../../lib/api-schema.ts";
import { requestDetailActions } from "./request-detail-actions.ts";

// 관리자이면서 본인 신청의 대여자인 주소(Hardhat 3번 계정)
const ADMIN = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";

type Badge = NonNullable<RentalRequestDetail["badge"]>;

const issuedBadge: Badge = {
  id: "21",
  status: "ISSUED",
  mismatch: false,
  mismatchReasons: [],
};

const detail: Pick<RentalRequestDetail, "badge" | "requester"> = {
  requester: {
    name: "가",
    department: "나",
    contact: "010-1234-5678",
    address: ADMIN,
  },
  badge: issuedBadge,
};

describe("신청 상세 버튼", () => {
  test("관리자이면서 대여자인 경우 수령 전 승인 배지면 수령 확인 버튼이 보인다", () => {
    expect(requestDetailActions(true, detail, ADMIN)).toEqual({
      canIssue: false,
      canReceive: true,
    });
  });

  test("관리자라도 대여자가 아니면 수령 확인 버튼이 보이지 않는다", () => {
    expect(requestDetailActions(true, detail, OTHER).canReceive).toBe(false);
  });

  test("대여자라도 수령 전 승인 상태가 아니면 수령 확인 버튼이 보이지 않는다", () => {
    const rented = { ...detail, badge: { ...issuedBadge, status: "RENTED" as const } };
    expect(requestDetailActions(false, rented, ADMIN).canReceive).toBe(false);
  });

  test("배지의 대여자가 신청자와 다르면 수령 확인 버튼이 보이지 않는다", () => {
    const different = {
      ...detail,
      badge: { ...issuedBadge, mismatch: true, mismatchReasons: ["renter" as const] },
    };
    expect(requestDetailActions(false, different, ADMIN).canReceive).toBe(false);
  });

  test("관리자는 배지가 없는 신청에 발급 버튼이 보인다", () => {
    expect(requestDetailActions(true, { ...detail, badge: null }, ADMIN)).toEqual({
      canIssue: true,
      canReceive: false,
    });
  });
});
