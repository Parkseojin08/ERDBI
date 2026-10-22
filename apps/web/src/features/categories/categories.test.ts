import { describe, expect, test, vi } from "vitest";
import { ApiError } from "../../lib/api-client.ts";
import type { ErrorCode } from "../../lib/api-schema.ts";
import {
  addCategory,
  categoryLabel,
  removeCategory,
  renameCategory,
  validateCategoryName,
} from "./categories.ts";

function apiError(code: ErrorCode, status: number, errors?: { field: string; message: string }[]) {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/equipment-categories",
    code,
    ...(errors ? { errors } : {}),
  });
}

function failing(code: ErrorCode, status: number) {
  return vi.fn(async () => {
    throw apiError(code, status);
  });
}

describe("분류 이름 검사", () => {
  test("빈 값·공백만 값은 거부하고 앞뒤 공백은 없앤다", () => {
    expect(validateCategoryName(" ").error).not.toBeNull();
    expect(validateCategoryName(" 전자기기 ")).toEqual({ value: "전자기기", error: null });
  });

  test("50자 초과는 거부한다", () => {
    expect(validateCategoryName("가".repeat(50)).error).toBeNull();
    expect(validateCategoryName("가".repeat(51)).error).not.toBeNull();
  });

  test("분류가 없는 장비는 미분류로 보인다", () => {
    expect(categoryLabel(null)).toBe("미분류");
    expect(categoryLabel("사무용품")).toBe("사무용품");
  });
});

describe("분류 추가·수정", () => {
  test("공백만 값은 요청하지 않는다", async () => {
    const api = { createCategory: vi.fn() };
    expect((await addCategory(api, "  ")).kind).toBe("invalid");
    expect(api.createCategory).not.toHaveBeenCalled();
  });

  test("공백을 없앤 이름으로 추가한다", async () => {
    const api = { createCategory: vi.fn(async () => ({ id: "1", name: "전자기기" })) };
    expect(await addCategory(api, " 전자기기 ")).toEqual({
      kind: "ok",
      category: { id: "1", name: "전자기기" },
    });
    expect(api.createCategory).toHaveBeenCalledWith({ name: "전자기기" });
  });

  test("이름 중복(category-name-taken)은 입력란 오류로 안내한다", async () => {
    const result = await addCategory(
      { createCategory: failing("category-name-taken", 409) },
      "전자기기",
    );
    expect(result).toEqual({
      kind: "invalid",
      message: expect.stringContaining("같은 이름의 분류가 이미 있습니다"),
    });

    const renamed = await renameCategory(
      { updateCategory: failing("category-name-taken", 409) },
      "1",
      "사무용품",
    );
    expect(renamed.kind).toBe("invalid");
  });

  test("API 입력 검증 오류는 입력란 오류가 된다", async () => {
    const api = {
      createCategory: vi.fn(async () => {
        throw apiError("validation-failed", 400, [{ field: "name", message: "너무 길다" }]);
      }),
    };
    expect(await addCategory(api, "a")).toEqual({ kind: "invalid", message: "너무 길다" });
  });

  test("권한 없음은 안내 문구로 돌려준다", async () => {
    const result = await addCategory({ createCategory: failing("admin-required", 403) }, "a");
    expect(result).toEqual({ kind: "failed", message: expect.stringContaining("관리자만") });
  });

  test("없는 분류 수정은 목록을 새로 불러오라고 안내한다", async () => {
    const result = await renameCategory({ updateCategory: failing("not-found", 404) }, "9", "a");
    expect(result).toEqual({ kind: "failed", message: expect.stringContaining("새로 불러오세요") });
  });
});

describe("분류 삭제", () => {
  test("삭제에 성공하면 ok다", async () => {
    const api = { deleteCategory: vi.fn(async () => undefined) };
    expect(await removeCategory(api, "1")).toEqual({ kind: "ok" });
    expect(api.deleteCategory).toHaveBeenCalledWith("1");
  });

  test("사용 중(category-in-use)이면 이유와 해결 방법을 안내한다", async () => {
    const result = await removeCategory({ deleteCategory: failing("category-in-use", 409) }, "1");
    expect(result).toEqual({
      kind: "failed",
      message: expect.stringContaining("이 분류를 쓰는 장비가 있어 삭제할 수 없습니다"),
    });
  });
});
