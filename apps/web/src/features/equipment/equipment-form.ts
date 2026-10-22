// 장비 등록·수정 입력 검사와 요청. API와 같은 규칙이다: 장비명은 앞뒤 공백을 없앤 뒤 1~100자,
// 사진은 선택이다. 최종 검사는 API가 하고, 여기서는 보내기 전에 미리 알려 준다.
// 사진 형식·크기는 API가 파일 내용으로 판단하므로(photo-type-unsupported·photo-too-large)
// 웹은 이름·크기를 믿고 거르지 않는다. 선택 창의 accept는 안내일 뿐이다.

import { type ApiClient, ApiError } from "../../lib/api-client.ts";
import { type Equipment, equipmentNameMaxLength } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";

/**
 * 수정 양식이 쓰는 장비 값. 장비 상세는 역할별 응답이라 관리자 응답에만 suspended가 있으므로
 * 양식은 suspended를 요구하지 않는다(수정은 중지 여부를 바꾸지 않는다).
 */
export type EditableEquipment = Omit<Equipment, "suspended">;

export interface EquipmentFormErrors {
  name?: string;
  photo?: string;
  /** 어느 항목의 오류도 아닌 안내(바꾼 내용이 없음 등). */
  form?: string;
}

/** 사진 선택 창이 보여 줄 형식(명세: JPEG·PNG·WebP). */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

function lengthOf(value: string): number {
  return Array.from(value).length;
}

/** 장비명을 검사한다. 통과하면 오류가 null이고 앞뒤 공백을 없앤 값을 돌려준다. */
export function validateEquipmentName(input: string): { value: string; error: string | null } {
  const value = input.trim();
  if (value === "") {
    return { value, error: "장비명을 입력하세요. 공백만으로는 저장할 수 없습니다." };
  }
  if (lengthOf(value) > equipmentNameMaxLength) {
    return { value, error: `장비명은 ${equipmentNameMaxLength}자까지 쓸 수 있습니다.` };
  }
  return { value, error: null };
}

/** 저장 입력. categoryId는 분류 식별자이고 ""이면 미분류다. 등록은 생략하면 보내지 않는다. */
export interface EquipmentSaveInput {
  name: string;
  photo: File | null;
  categoryId?: string;
}

export type EquipmentSaveResult =
  | { kind: "ok"; equipment: Equipment }
  | { kind: "invalid"; errors: EquipmentFormErrors }
  | { kind: "failed"; message: string };

function toFailure(error: unknown, action: string): EquipmentSaveResult {
  if (error instanceof ApiError) {
    if (error.code === "photo-too-large" || error.code === "photo-type-unsupported") {
      return { kind: "invalid", errors: { photo: describeError(error) } };
    }
    if (error.code === "validation-failed") {
      const nameError = error.problem.errors?.find((item) => item.field === "name");
      if (nameError) return { kind: "invalid", errors: { name: nameError.message } };
    }
  }
  return { kind: "failed", message: `${action}에 실패했습니다. ${describeError(error)}` };
}

/** 장비를 등록한다. 사진은 없어도 된다. */
export async function createEquipment(
  api: Pick<ApiClient, "createEquipment">,
  input: EquipmentSaveInput,
): Promise<EquipmentSaveResult> {
  const name = validateEquipmentName(input.name);
  if (name.error) return { kind: "invalid", errors: { name: name.error } };
  try {
    const equipment = await api.createEquipment({
      name: name.value,
      photo: input.photo,
      ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
    });
    return { kind: "ok", equipment };
  } catch (error) {
    return toFailure(error, "장비 등록");
  }
}

/**
 * 장비를 수정한다. 장비명이 달라졌을 때만 이름을, 사진을 골랐을 때만 사진을,
 * 분류가 달라졌을 때만 분류를 보낸다. 바꾼 내용이 없으면 요청하지 않는다.
 * 분류만 바꾸고 사진이 없으면 장비명도 함께 보낸다(명세: name·photo 중 하나는 있어야 한다).
 */
export async function updateEquipment(
  api: Pick<ApiClient, "updateEquipment">,
  current: EditableEquipment,
  input: EquipmentSaveInput,
): Promise<EquipmentSaveResult> {
  const name = validateEquipmentName(input.name);
  if (name.error) return { kind: "invalid", errors: { name: name.error } };
  const nameChanged = name.value !== current.name;
  const categoryChanged =
    input.categoryId !== undefined && input.categoryId !== (current.categoryId ?? "");
  if (!nameChanged && !input.photo && !categoryChanged) {
    return { kind: "invalid", errors: { form: "바꾼 내용이 없습니다." } };
  }
  try {
    const equipment = await api.updateEquipment(current.id, {
      ...(nameChanged || (categoryChanged && !input.photo) ? { name: name.value } : {}),
      ...(categoryChanged && input.categoryId !== undefined
        ? { categoryId: input.categoryId }
        : {}),
      photo: input.photo,
    });
    return { kind: "ok", equipment };
  } catch (error) {
    return toFailure(error, "장비 수정");
  }
}
