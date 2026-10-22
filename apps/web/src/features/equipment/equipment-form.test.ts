import { describe, expect, test, vi } from "vitest";
import { ApiError } from "../../lib/api-client.ts";
import type { Equipment, ErrorCode } from "../../lib/api-schema.ts";
import { createEquipment, updateEquipment, validateEquipmentName } from "./equipment-form.ts";
import { parseEquipmentSearch } from "./search.ts";

const current: Equipment = {
  id: "12",
  name: "노트북",
  hasPhoto: true,
  categoryId: "3",
  categoryName: "전자기기",
  suspended: false,
};

function apiError(code: ErrorCode, status: number, errors?: { field: string; message: string }[]) {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/equipment",
    code,
    ...(errors ? { errors } : {}),
  });
}

describe("장비명 검사", () => {
  test("빈 값·공백만 값은 거부하고 앞뒤 공백은 없앤다", () => {
    expect(validateEquipmentName("").error).not.toBeNull();
    expect(validateEquipmentName("   \t ").error).not.toBeNull();
    expect(validateEquipmentName("  노트북 ")).toEqual({ value: "노트북", error: null });
  });

  test("100자 초과는 거부하고 100자는 받는다", () => {
    expect(validateEquipmentName("가".repeat(100)).error).toBeNull();
    expect(validateEquipmentName("가".repeat(101)).error).not.toBeNull();
  });
});

describe("장비 등록", () => {
  test("공백만 값은 요청 없이 거부한다", async () => {
    const api = { createEquipment: vi.fn() };
    const result = await createEquipment(api, { name: "  ", photo: null });
    expect(result.kind).toBe("invalid");
    expect(api.createEquipment).not.toHaveBeenCalled();
  });

  test("사진 없이 등록할 수 있고 공백을 없앤 이름을 보낸다", async () => {
    const created = {
      id: "13",
      name: "카메라",
      hasPhoto: false,
      categoryId: null,
      categoryName: null,
      suspended: false,
    };
    const api = { createEquipment: vi.fn(async () => created) };
    const result = await createEquipment(api, { name: " 카메라 ", photo: null });
    expect(result).toEqual({ kind: "ok", equipment: created });
    expect(api.createEquipment).toHaveBeenCalledWith({ name: "카메라", photo: null });
  });

  test("사진 오류 코드는 사진 항목의 오류가 된다", async () => {
    for (const code of ["photo-too-large", "photo-type-unsupported"] as const) {
      const api = {
        createEquipment: vi.fn(async () => {
          throw apiError(code, code === "photo-too-large" ? 413 : 415);
        }),
      };
      const result = await createEquipment(api, { name: "a", photo: null });
      expect(result.kind).toBe("invalid");
      if (result.kind === "invalid") expect(result.errors.photo).toBeTruthy();
    }
  });

  test("API의 validation-failed는 장비명 항목의 오류가 된다", async () => {
    const api = {
      createEquipment: vi.fn(async () => {
        throw apiError("validation-failed", 400, [{ field: "name", message: "비어 있다" }]);
      }),
    };
    expect(await createEquipment(api, { name: "a", photo: null })).toEqual({
      kind: "invalid",
      errors: { name: "비어 있다" },
    });
  });

  test("권한 오류와 저장소 오류는 안내 문구로 돌려준다", async () => {
    const forbidden = {
      createEquipment: vi.fn(async () => {
        throw apiError("admin-required", 403);
      }),
    };
    const denied = await createEquipment(forbidden, { name: "a", photo: null });
    expect(denied).toEqual({ kind: "failed", message: expect.stringContaining("관리자만") });

    const storage = {
      createEquipment: vi.fn(async () => {
        throw apiError("storage-unavailable", 503);
      }),
    };
    const down = await createEquipment(storage, { name: "a", photo: null });
    expect(down).toEqual({ kind: "failed", message: expect.stringContaining("저장소") });
  });
});

describe("장비 수정", () => {
  test("바뀐 것이 없으면 요청하지 않는다", async () => {
    const api = { updateEquipment: vi.fn() };
    const result = await updateEquipment(api, current, { name: " 노트북 ", photo: null });
    expect(result).toEqual({ kind: "invalid", errors: { form: "바꾼 내용이 없습니다." } });
    expect(api.updateEquipment).not.toHaveBeenCalled();
  });

  test("이름만 바뀌면 이름만 보낸다", async () => {
    const api = { updateEquipment: vi.fn(async () => ({ ...current, name: "새 이름" })) };
    await updateEquipment(api, current, { name: "새 이름", photo: null });
    expect(api.updateEquipment).toHaveBeenCalledWith("12", { name: "새 이름", photo: null });
  });

  test("사진만 고르면 이름은 보내지 않는다", async () => {
    const photo = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
    const api = { updateEquipment: vi.fn(async () => current) };
    await updateEquipment(api, current, { name: "노트북", photo });
    expect(api.updateEquipment).toHaveBeenCalledWith("12", { photo });
  });

  test("장비명을 비우면 거부한다", async () => {
    const api = { updateEquipment: vi.fn() };
    const result = await updateEquipment(api, current, { name: " ", photo: null });
    expect(result.kind).toBe("invalid");
    expect(api.updateEquipment).not.toHaveBeenCalled();
  });

  test("분류가 그대로면 바뀐 것으로 보지 않는다", async () => {
    const api = { updateEquipment: vi.fn() };
    const result = await updateEquipment(api, current, {
      name: "노트북",
      photo: null,
      categoryId: "3",
    });
    expect(result.kind).toBe("invalid");
    expect(api.updateEquipment).not.toHaveBeenCalled();
  });

  test("분류만 바꾸면 분류와 장비명을 보낸다(명세: name·photo 중 하나는 필요)", async () => {
    const api = { updateEquipment: vi.fn(async () => current) };
    await updateEquipment(api, current, { name: "노트북", photo: null, categoryId: "5" });
    expect(api.updateEquipment).toHaveBeenCalledWith("12", {
      name: "노트북",
      categoryId: "5",
      photo: null,
    });
  });

  test("미분류로 바꾸면 빈 분류를 보낸다", async () => {
    const api = { updateEquipment: vi.fn(async () => current) };
    await updateEquipment(api, current, { name: "노트북", photo: null, categoryId: "" });
    expect(api.updateEquipment).toHaveBeenCalledWith("12", {
      name: "노트북",
      categoryId: "",
      photo: null,
    });
  });

  test("사진과 분류를 함께 바꾸면 이름은 보내지 않는다", async () => {
    const photo = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
    const api = { updateEquipment: vi.fn(async () => current) };
    await updateEquipment(api, current, { name: "노트북", photo, categoryId: "" });
    expect(api.updateEquipment).toHaveBeenCalledWith("12", { categoryId: "", photo });
  });
});

describe("장비 등록의 분류", () => {
  test("분류를 고르면 함께 보내고, 고르지 않으면 보내지 않는다", async () => {
    const created = {
      id: "13",
      name: "카메라",
      hasPhoto: false,
      categoryId: "5",
      categoryName: "a",
      suspended: false,
    };
    const api = { createEquipment: vi.fn(async () => created) };
    await createEquipment(api, { name: "카메라", photo: null, categoryId: "5" });
    expect(api.createEquipment).toHaveBeenLastCalledWith({
      name: "카메라",
      photo: null,
      categoryId: "5",
    });
    await createEquipment(api, { name: "카메라", photo: null });
    expect(api.createEquipment).toHaveBeenLastCalledWith({ name: "카메라", photo: null });
  });
});

describe("장비 목록 검색 파라미터", () => {
  test("검색어는 공백을 없애고 빈 값은 뺀다", () => {
    expect(parseEquipmentSearch({ q: "  노트북 " })).toEqual({ q: "노트북" });
    expect(parseEquipmentSearch({ q: "   " })).toEqual({});
    expect(parseEquipmentSearch({ q: 5 })).toEqual({});
  });

  test("쪽 번호는 2 이상의 정수만 받고 그 밖은 1쪽(생략)이다", () => {
    expect(parseEquipmentSearch({ page: "3" })).toEqual({ page: 3 });
    expect(parseEquipmentSearch({ page: 2 })).toEqual({ page: 2 });
    for (const bad of ["0", "-1", "1.5", "abc", "", "1", undefined]) {
      expect(parseEquipmentSearch({ page: bad })).toEqual({});
    }
  });
});
