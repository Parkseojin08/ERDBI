import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { ApiError, ApiUnreachableError } from "@/lib/api-client.ts";
import { type Equipment, type ErrorCode, errorCodes } from "@/lib/api-schema.ts";
import {
  apiErrorMessages,
  describeError,
  describeSuspendError,
  equipmentSuspendedMessage,
} from "@/lib/error-messages.ts";
import {
  type EquipmentStatusInput,
  equipmentStatusTags,
  isSuspended,
  issueBlockedBySuspension,
  requestAvailability,
  SUSPENDED_LABEL,
  setEquipmentSuspended,
} from "./suspension.ts";

const base = {
  id: "12",
  name: "노트북",
  hasPhoto: false,
  categoryId: null,
  categoryName: null,
};
const equipment: Equipment = { ...base, suspended: false };
// 대여자 응답(EquipmentListItem·EquipmentDetail)에는 suspended 필드 자체가 없다.
const renterItem = { ...base, available: false, pending: false };
const adminSuspended = { ...base, available: false, pending: false, suspended: true };

function apiError(code: ErrorCode, status: number): ApiError {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/equipment/12/suspend",
    code,
  });
}

function labels(item: EquipmentStatusInput): string[] {
  return equipmentStatusTags(item).map((tag) => tag.label);
}

describe("사용 중지 표기", () => {
  test("관리자 응답의 suspended가 true면 대여 불가와 함께 글자로 사용 중지를 보인다", () => {
    expect(isSuspended(adminSuspended)).toBe(true);
    expect(labels(adminSuspended)).toEqual(["대여 불가", SUSPENDED_LABEL]);
    expect(SUSPENDED_LABEL).toBe("사용 중지");
  });

  test("관리자 응답이라도 suspended가 false면 사용 중지를 보이지 않는다", () => {
    expect(labels({ ...adminSuspended, available: true, suspended: false })).toEqual(["대여 가능"]);
  });

  test("처리 중은 사용 중지 뒤에 붙는다", () => {
    expect(labels({ ...adminSuspended, pending: true })).toEqual([
      "대여 불가",
      SUSPENDED_LABEL,
      "처리 중",
    ]);
  });

  test("색은 보조이고 상태는 글자로 구분한다(사용 중지와 대여 불가는 같은 색이어도 글자가 다르다)", () => {
    const tags = equipmentStatusTags(adminSuspended);
    expect(new Set(tags.map((tag) => tag.label)).size).toBe(tags.length);
  });
});

describe("대여자 화면에는 사용 중지 문구가 없다", () => {
  test("대여자 응답(suspended 없음)은 대여 불가만 보인다", () => {
    expect(isSuspended(renterItem)).toBe(false);
    expect(labels(renterItem)).toEqual(["대여 불가"]);
    expect(labels({ ...renterItem, pending: true })).toEqual(["대여 불가", "처리 중"]);
    expect(labels({ ...renterItem, available: true })).toEqual(["대여 가능"]);
  });

  test("대여자가 받는 신청 거부 문구(equipment-unavailable)에 사용 중지가 없다", () => {
    expect(describeError(apiError("equipment-unavailable", 409))).not.toContain(SUSPENDED_LABEL);
  });

  test("관리자 전용 코드 외의 오류 문구에 사용 중지가 없다", () => {
    const adminOnly = new Set<ErrorCode>(["equipment-suspended"]);
    for (const code of errorCodes) {
      if (adminOnly.has(code)) continue;
      expect(apiErrorMessages[code], code).not.toContain(SUSPENDED_LABEL);
    }
  });

  test("사용 중지 글자를 직접 쓰는 화면은 관리자 버튼을 그리는 장비 상세뿐이다", () => {
    // 대여자도 여는 화면(장비 목록·신청·신청 목록 등)에 글자를 직접 두지 않는다.
    // 장비 상세는 관리자 응답(suspended 있음)일 때만 중지·재개 버튼과 확인 창을 그린다.
    const dirs = ["../../routes/", "../../components/", "../../features/"];
    const found: string[] = [];
    for (const dir of dirs) {
      const url = new URL(dir, import.meta.url);
      // 화면 파일은 단위 폴더(routes/equipment-detail/ 등) 안에도 있으므로 하위 폴더까지 본다.
      for (const entry of readdirSync(url, { recursive: true, encoding: "utf8" })) {
        const file = entry.replaceAll("\\", "/");
        if (!file.endsWith(".tsx")) continue;
        // 주석은 화면에 나오지 않으므로 빼고 본다.
        const code = readFileSync(new URL(file, url), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/^\s*\/\/.*$/gm, "");
        if (code.includes(SUSPENDED_LABEL)) found.push(file.split("/").at(-1) ?? file);
      }
    }
    expect(found).toEqual(["equipment-detail.tsx"]);
  });
});

describe("사용 중지·재개 요청", () => {
  test("중지는 suspendEquipment, 재개는 resumeEquipment를 부른다", async () => {
    const api = {
      suspendEquipment: vi.fn(async () => ({ ...equipment, suspended: true })),
      resumeEquipment: vi.fn(async () => equipment),
    };
    expect(await setEquipmentSuspended(api, "12", true)).toEqual({
      kind: "ok",
      equipment: { ...equipment, suspended: true },
    });
    expect(api.suspendEquipment).toHaveBeenCalledWith("12");
    expect(await setEquipmentSuspended(api, "12", false)).toEqual({ kind: "ok", equipment });
    expect(api.resumeEquipment).toHaveBeenCalledWith("12");
  });

  test("대여권이 유효한 장비(equipment-badge-active)는 중지할 수 없다는 안내를 보인다", async () => {
    const api = {
      suspendEquipment: vi.fn(async () => {
        throw apiError("equipment-badge-active", 409);
      }),
      resumeEquipment: vi.fn(),
    };
    const result = await setEquipmentSuspended(api, "12", true);
    expect(result).toEqual({
      kind: "failed",
      message:
        "대여권이 발급됐거나 대여 중인 장비는 사용 중지할 수 없습니다. 반납 확인을 마친 뒤 다시 시도하세요.",
    });
  });

  test("다른 실패는 동작 이름과 공통 문구를 붙인다", async () => {
    const api = {
      suspendEquipment: vi.fn(),
      resumeEquipment: vi.fn(async () => {
        throw new ApiUnreachableError();
      }),
    };
    expect(await setEquipmentSuspended(api, "12", false)).toEqual({
      kind: "failed",
      message:
        "사용 재개에 실패했습니다. API에 연결할 수 없습니다. API 서버가 켜져 있는지 확인하세요.",
    });
  });

  test("equipment-badge-active의 공통 문구(발급 기준)는 바꾸지 않는다", () => {
    expect(describeError(apiError("equipment-badge-active", 409))).toBe(
      "이 장비에는 이미 유효한 대여권이 있어 발급할 수 없습니다.",
    );
    expect(describeSuspendError(apiError("not-found", 404))).toBe("대상을 찾을 수 없습니다.");
  });
});

describe("신청 상세의 발급 막기", () => {
  test("관리자 장비 상세의 suspended가 true면 발급을 막는다", () => {
    expect(issueBlockedBySuspension(adminSuspended, false)).toBe(true);
    expect(issueBlockedBySuspension({ ...adminSuspended, suspended: false }, false)).toBe(false);
  });

  test("장비 상세가 아직 없거나 대여자 응답이면 막지 않는다(발급 입력 조회가 최종 확인)", () => {
    expect(issueBlockedBySuspension(undefined, false)).toBe(false);
    expect(issueBlockedBySuspension(renterItem, false)).toBe(false);
  });

  test("발급 입력 조회가 equipment-suspended로 거부됐으면 막는다", () => {
    expect(issueBlockedBySuspension(undefined, true)).toBe(true);
    expect(issueBlockedBySuspension({ ...adminSuspended, suspended: false }, true)).toBe(true);
  });

  test("equipment-suspended 문구는 사용 중지 안내다", () => {
    expect(describeError(apiError("equipment-suspended", 409))).toBe(equipmentSuspendedMessage);
    expect(equipmentSuspendedMessage).toContain("사용 중지된 장비라 발급할 수 없습니다");
  });
});

describe("장비 상세 신청 가능 여부", () => {
  test("대여 가능이면 신청할 수 있고 이유는 없다", () => {
    expect(requestAvailability({ ...renterItem, available: true })).toEqual({
      canRequest: true,
      reason: null,
    });
  });

  test("대여자 응답의 대여 불가는 신청을 막고 사용 중지·처리 중을 말하지 않는 이유를 보인다", () => {
    const result = requestAvailability(renterItem);
    expect(result.canRequest).toBe(false);
    expect(result.reason).toContain("대여할 수 없는 장비");
    expect(result.reason).not.toContain(SUSPENDED_LABEL);
    expect(result.reason).not.toContain("처리 중");
  });

  test("관리자 응답의 사용 중지 장비는 사용 중지 이유를 보인다", () => {
    const result = requestAvailability(adminSuspended);
    expect(result.canRequest).toBe(false);
    expect(result.reason).toContain(SUSPENDED_LABEL);
  });

  test("관리자 응답에 권한자 정보가 있으면 대여권 이유를 보인다", () => {
    const result = requestAvailability({ available: false, suspended: false, holder: {} });
    expect(result.canRequest).toBe(false);
    expect(result.reason).toContain("대여권이 발급된 장비");
  });

  test("관리자 응답이라도 대여 가능이면 신청할 수 있다", () => {
    expect(
      requestAvailability({ available: true, suspended: false, holder: null }).canRequest,
    ).toBe(true);
  });
});
