import { describe, expect, test } from "vitest";
import { ApiError, ApiUnreachableError } from "./api-client.ts";
import type { ErrorCode } from "./api-schema.ts";
import {
  apiErrorMessages,
  describeError,
  describeRequestDetailError,
  requestNotFoundMessage,
} from "./error-messages.ts";

function apiError(code: ErrorCode, status: number): ApiError {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/requests/7",
    code,
  });
}

describe("신청 상세 오류 문구", () => {
  test("API not-found는 확정 문구를 그대로 보인다", () => {
    expect(describeRequestDetailError(apiError("not-found", 404))).toBe("신청을 찾을 수 없습니다.");
    expect(requestNotFoundMessage).toBe("신청을 찾을 수 없습니다.");
  });

  test("신청 상세의 다른 API 오류는 기존 안내와 공통 문구를 붙인다", () => {
    expect(describeRequestDetailError(apiError("internal-error", 500))).toBe(
      "신청을 불러오지 못했습니다. 서버에서 오류가 났습니다. 잠시 뒤 다시 시도하세요.",
    );
  });

  test("API에 연결할 수 없는 경우도 기존 안내 문구를 그대로 쓴다", () => {
    expect(describeRequestDetailError(new ApiUnreachableError())).toBe(
      "신청을 불러오지 못했습니다. API에 연결할 수 없습니다. API 서버가 켜져 있는지 확인하세요.",
    );
  });

  test("다른 화면이 쓰는 공통 not-found 문구는 바뀌지 않는다", () => {
    expect(apiErrorMessages["not-found"]).toBe("대상을 찾을 수 없습니다.");
    expect(describeError(apiError("not-found", 404))).toBe("대상을 찾을 수 없습니다.");
  });
});
