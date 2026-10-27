import { describe, expect, test, vi } from "vitest";
import { ApiError } from "../../lib/api-client.ts";
import type { ErrorCode } from "../../lib/api-schema.ts";
import { saveProfile } from "./profile.ts";
import { contactFormatMessage } from "./signup/signup.ts";
import { withdraw } from "./withdraw.ts";

function apiError(code: ErrorCode, status: number, errors?: { field: string; message: string }[]) {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/me",
    code,
    ...(errors ? { errors } : {}),
  });
}

const input = { name: " 가 ", department: "나", contact: "010-1234-5678" };

describe("내 정보 수정", () => {
  test("공백을 없앤 값으로 저장한다", async () => {
    const profile = { name: "가", department: "나", contact: "010-1234-5678" };
    const api = { updateProfile: vi.fn(async () => profile) };
    expect(await saveProfile(api, input)).toEqual({ kind: "ok", profile });
    expect(api.updateProfile).toHaveBeenCalledWith(profile);
  });

  test("빈 항목이 있으면 요청하지 않는다", async () => {
    const api = { updateProfile: vi.fn() };
    const result = await saveProfile(api, { ...input, contact: "  " });
    expect(result.kind).toBe("invalid");
    expect(api.updateProfile).not.toHaveBeenCalled();
  });

  test.each(["010-1010101-10101", "01012345678", "010-12ab-5678"])(
    "연락처 형식이 틀리면(%s) 요청하지 않고 예시가 든 안내를 돌려준다",
    async (contact) => {
      const api = { updateProfile: vi.fn() };
      expect(await saveProfile(api, { ...input, contact })).toEqual({
        kind: "invalid",
        errors: { contact: contactFormatMessage },
      });
      expect(api.updateProfile).not.toHaveBeenCalled();
    },
  );

  test("API의 연락처 형식 오류(400)는 연락처 항목 오류가 된다", async () => {
    const message = "하이픈을 넣은 전화번호여야 한다(예: 010-1234-5678)";
    const api = {
      updateProfile: vi.fn(async () => {
        throw apiError("validation-failed", 400, [{ field: "contact", message }]);
      }),
    };
    expect(await saveProfile(api, input)).toEqual({
      kind: "invalid",
      errors: { contact: message },
    });
  });

  test("API 입력 검증 오류는 항목별 오류가 된다", async () => {
    const api = {
      updateProfile: vi.fn(async () => {
        throw apiError("validation-failed", 400, [{ field: "department", message: "길다" }]);
      }),
    };
    expect(await saveProfile(api, input)).toEqual({
      kind: "invalid",
      errors: { department: "길다" },
    });
  });

  test("그 밖의 오류는 안내 문구로 돌려준다", async () => {
    const api = {
      updateProfile: vi.fn(async () => {
        throw apiError("chain-unavailable", 503);
      }),
    };
    const result = await saveProfile(api, input);
    expect(result.kind).toBe("failed");
  });
});

describe("회원 탈퇴", () => {
  test("성공한 뒤에만 로그인 상태를 비운다", async () => {
    const clearSession = vi.fn();
    const api = { withdraw: vi.fn(async () => undefined) };
    expect(await withdraw({ api, clearSession })).toEqual({ kind: "ok" });
    expect(clearSession).toHaveBeenCalledTimes(1);
  });

  test("관리자 지갑(admin-withdrawal-denied)은 거부 이유를 안내하고 로그인 상태를 유지한다", async () => {
    const clearSession = vi.fn();
    const api = {
      withdraw: vi.fn(async () => {
        throw apiError("admin-withdrawal-denied", 403);
      }),
    };
    expect(await withdraw({ api, clearSession })).toEqual({
      kind: "failed",
      message: expect.stringContaining("관리자 지갑은 탈퇴할 수 없습니다"),
    });
    expect(clearSession).not.toHaveBeenCalled();
  });
});
