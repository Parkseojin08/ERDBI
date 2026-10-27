import { describe, expect, test, vi } from "vitest";
import { ApiError } from "../../../lib/api-client.ts";
import type { ErrorCode, ProblemFieldError, SignupRequest } from "../../../lib/api-schema.ts";
import { contactFormatMessage, signUp, signupInputProps, validateSignup } from "./signup.ts";

const valid = { name: "홍길동", department: "장비관리팀", contact: "010-0000-0000" };

function apiError(status: number, code: ErrorCode, errors?: ProblemFieldError[]): ApiError {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/me",
    code,
    ...(errors ? { errors } : {}),
  });
}

function failingSignup(error: ApiError) {
  return {
    signup: async (): Promise<never> => {
      throw error;
    },
  };
}

const me = {
  address: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  registered: true,
  isAdmin: false,
  user: { id: "0199d4f0-0000-7000-8000-000000000001", ...valid },
};

describe("가입 입력 검사", () => {
  test("앞뒤 공백을 없앤 값을 돌려준다", () => {
    expect(
      validateSignup({ name: "  홍길동 ", department: "\t장비관리팀", contact: "010-0000-0000\n" }),
    ).toEqual({ ok: true, value: valid });
  });

  test("빈 값을 거부한다", () => {
    const result = validateSignup({ name: "", department: "", contact: "" });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.ok ? {} : result.errors)).toEqual(["name", "department", "contact"]);
  });

  test("공백만 있는 값을 거부한다", () => {
    const result = validateSignup({ ...valid, name: "   ", contact: " \t\n　" });
    expect(result).toEqual({
      ok: false,
      errors: {
        name: "이름을(를) 입력하세요. 공백만으로는 가입할 수 없습니다.",
        contact: "연락처을(를) 입력하세요. 공백만으로는 가입할 수 없습니다.",
      },
    });
  });

  test("최대 글자 수(이름 50, 부서 100)까지 받고, 연락처 포함 넘으면 거부한다(길이 안내가 먼저다)", () => {
    expect(
      validateSignup({
        name: "가".repeat(50),
        department: "나".repeat(100),
        contact: "010-1234-5678",
      }).ok,
    ).toBe(true);

    const result = validateSignup({
      name: "가".repeat(51),
      department: "나".repeat(101),
      contact: "1".repeat(101),
    });
    expect(result).toEqual({
      ok: false,
      errors: {
        name: "이름은(는) 50자까지 쓸 수 있습니다.",
        department: "부서은(는) 100자까지 쓸 수 있습니다.",
        contact: "연락처은(는) 100자까지 쓸 수 있습니다.",
      },
    });
  });

  test.each(["010-1234-5678", "011-123-4567", "02-123-4567", "031-1234-5678", " 010-0000-0000 "])(
    "연락처 형식 허용: %s",
    (contact) => {
      expect(validateSignup({ ...valid, contact })).toEqual({
        ok: true,
        value: { ...valid, contact: contact.trim() },
      });
    },
  );

  test.each([
    "010-1010101-10101",
    "01012345678",
    "010-12ab-5678",
    "연락처",
    "010 1234 5678",
    "+82-10-1234-5678",
  ])("연락처 형식 거부: %s (예시가 든 안내)", (contact) => {
    expect(validateSignup({ ...valid, contact })).toEqual({
      ok: false,
      errors: { contact: contactFormatMessage },
    });
    expect(contactFormatMessage).toContain("010-1234-5678");
  });

  test("연락처 입력란은 전화번호 키패드와 예시를 보인다", () => {
    expect(signupInputProps.contact).toEqual({
      inputMode: "tel",
      placeholder: "예: 010-1234-5678",
      autoComplete: "tel",
    });
    expect(signupInputProps.name).toEqual({});
  });

  test("글자 수는 공백을 없앤 뒤에, 코드 포인트로 센다", () => {
    expect(validateSignup({ ...valid, name: `  ${"가".repeat(50)}  ` }).ok).toBe(true);
    expect(validateSignup({ ...valid, name: "😀".repeat(50) }).ok).toBe(true);
    expect(validateSignup({ ...valid, name: "😀".repeat(51) }).ok).toBe(false);
  });
});

describe("가입 요청", () => {
  test("검사를 통과하면 공백을 없앤 값으로 요청하고 내 정보를 돌려준다", async () => {
    const signup = vi.fn(async (_body: SignupRequest) => me);

    await expect(signUp({ signup }, { ...valid, name: " 홍길동 " })).resolves.toEqual({
      kind: "ok",
      me,
    });
    expect(signup).toHaveBeenCalledWith(valid);
  });

  test("검사에서 걸리면 요청을 보내지 않는다", async () => {
    const signup = vi.fn(async (_body: SignupRequest) => me);

    const result = await signUp({ signup }, { ...valid, department: "  " });

    expect(result.kind).toBe("invalid");
    expect(signup).not.toHaveBeenCalled();
  });

  test("API의 validation-failed는 필드별 안내가 된다", async () => {
    const api = failingSignup(
      apiError(400, "validation-failed", [
        { field: "contact", message: "빈 값은 쓸 수 없다" },
        { field: "contact", message: "100자 이하여야 한다" },
        { field: "unknown", message: "정의되지 않은 필드다" },
      ]),
    );

    await expect(signUp(api, valid)).resolves.toEqual({
      kind: "invalid",
      errors: { contact: "빈 값은 쓸 수 없다" },
    });
  });

  test("API의 연락처 형식 오류(400)는 연락처 입력란 안내가 된다", async () => {
    const message = "하이픈을 넣은 전화번호여야 한다(예: 010-1234-5678)";
    const api = failingSignup(apiError(400, "validation-failed", [{ field: "contact", message }]));
    await expect(signUp(api, valid)).resolves.toEqual({
      kind: "invalid",
      errors: { contact: message },
    });
  });

  test("이미 가입한 지갑(409)은 already-registered다", async () => {
    const api = failingSignup(apiError(409, "already-registered"));
    await expect(signUp(api, valid)).resolves.toEqual({ kind: "already-registered" });
  });

  test("그 밖의 오류는 안내 문구가 된다", async () => {
    const result = await signUp(failingSignup(apiError(503, "chain-unavailable")), valid);
    expect(result.kind).toBe("failed");
    expect(result).toHaveProperty("message", expect.stringContaining("가입에 실패했습니다."));
  });
});
