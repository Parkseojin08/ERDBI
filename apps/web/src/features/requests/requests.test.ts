import { describe, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api-client.ts";
import type { ErrorCode, RentalRequest } from "@/lib/api-schema.ts";
import { submitRequest, validateReason } from "./request-form.ts";
import { parseRequestSearch, statusLabels } from "./status/status.ts";

const rental: RentalRequest = {
  id: "7",
  equipment: { id: "12", name: "노트북" },
  reason: "행사",
  status: "REQUESTED",
  requester: {
    name: "가",
    department: "나",
    contact: "010-1234-5678",
    address: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
  },
  pending: false,
};

function apiError(code: ErrorCode, status: number, errors?: { field: string; message: string }[]) {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/requests",
    code,
    ...(errors ? { errors } : {}),
  });
}

describe("신청 사유 검사", () => {
  test("빈 값·공백만 값은 거부하고 앞뒤 공백은 없앤다", () => {
    expect(validateReason("").error).not.toBeNull();
    expect(validateReason(" \n\t ").error).not.toBeNull();
    expect(validateReason(" 행사 용 ")).toEqual({ value: "행사 용", error: null });
  });
});

describe("신청 등록", () => {
  test("공백만 사유는 요청 없이 거부한다", async () => {
    const api = { createRequest: vi.fn() };
    const result = await submitRequest(api, { equipmentId: "12", reason: "   " });
    expect(result.kind).toBe("invalid");
    expect(api.createRequest).not.toHaveBeenCalled();
  });

  test("공백을 없앤 사유로 요청하고 결과를 돌려준다", async () => {
    const api = { createRequest: vi.fn(async () => rental) };
    const result = await submitRequest(api, { equipmentId: "12", reason: " 행사 " });
    expect(result).toEqual({ kind: "ok", request: rental });
    expect(api.createRequest).toHaveBeenCalledWith({ equipmentId: "12", reason: "행사" });
  });

  test("없는 장비는 not-found, 사유 검증 실패는 사유 오류가 된다", async () => {
    const missing = {
      createRequest: vi.fn(async () => {
        throw apiError("not-found", 404);
      }),
    };
    expect(await submitRequest(missing, { equipmentId: "99", reason: "a" })).toEqual({
      kind: "not-found",
    });

    const invalid = {
      createRequest: vi.fn(async () => {
        throw apiError("validation-failed", 400, [{ field: "reason", message: "비어 있다" }]);
      }),
    };
    expect(await submitRequest(invalid, { equipmentId: "12", reason: "a" })).toEqual({
      kind: "invalid",
      reason: "비어 있다",
    });
  });

  test("대여 불가 장비의 409는 안내 문구와 함께 unavailable이 된다", async () => {
    const api = {
      createRequest: vi.fn(async () => {
        throw apiError("equipment-unavailable", 409);
      }),
    };
    expect(await submitRequest(api, { equipmentId: "12", reason: "a" })).toEqual({
      kind: "unavailable",
      message: "지금 대여할 수 없는 장비라 신청할 수 없습니다.",
    });
  });

  test("같은 장비에 진행 중인 신청이 있으면 409는 확정 문구와 함께 in-progress가 된다", async () => {
    const api = {
      createRequest: vi.fn(async () => {
        throw apiError("request-in-progress", 409);
      }),
    };
    expect(await submitRequest(api, { equipmentId: "12", reason: "a" })).toEqual({
      kind: "in-progress",
      message: "이 장비에 진행 중인 신청이 있습니다. 반납이 끝난 뒤 다시 신청하세요.",
    });
  });

  test("그 밖의 오류는 안내 문구로 돌려준다", async () => {
    const api = {
      createRequest: vi.fn(async () => {
        throw apiError("not-registered", 403);
      }),
    };
    const result = await submitRequest(api, { equipmentId: "12", reason: "a" });
    expect(result.kind).toBe("failed");
  });
});

describe("신청 검색 파라미터", () => {
  test("상태는 명세의 값만 받는다", () => {
    expect(parseRequestSearch({ status: "RENTED" })).toEqual({ status: "RENTED" });
    expect(parseRequestSearch({ status: "DONE" })).toEqual({});
    expect(parseRequestSearch({ status: "RENTED", page: "2" })).toEqual({
      status: "RENTED",
      page: 2,
    });
  });

  test("모든 상태에 화면 표기가 있다", () => {
    expect(Object.keys(statusLabels).toSorted()).toEqual(
      ["ISSUED", "RENTED", "REQUESTED", "RETURNED"].toSorted(),
    );
  });
});
