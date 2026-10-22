// 장비 분류 관리(관리자). API와 같은 규칙이다: 앞뒤 공백을 없앤 뒤 1~50자.
// 같은 이름 중복(category-name-taken)과 사용 중 삭제(category-in-use)는 API가 409로 거부하고,
// 여기서는 그 이유를 안내 문구로 바꾼다.

import { type ApiClient, ApiError } from "../../lib/api-client.ts";
import type { EquipmentCategory } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";

export const categoryNameMaxLength = 50;

/** 분류 목록 조회 키. 분류를 바꾸면 이 키와 장비 조회(["equipment"])를 다시 받는다. */
export const CATEGORIES_QUERY_KEY = ["equipment-categories"] as const;

/** 장비에 분류가 없을 때(categoryName null) 보이는 이름. */
export const UNCATEGORIZED_LABEL = "미분류";

/** 장비 분류 표시 이름. */
export function categoryLabel(categoryName: string | null): string {
  return categoryName ?? UNCATEGORIZED_LABEL;
}

function lengthOf(value: string): number {
  return Array.from(value).length;
}

/** 분류 이름을 검사한다. 통과하면 오류가 null이고 앞뒤 공백을 없앤 값을 돌려준다. */
export function validateCategoryName(input: string): { value: string; error: string | null } {
  const value = input.trim();
  if (value === "") {
    return { value, error: "분류 이름을 입력하세요. 공백만으로는 저장할 수 없습니다." };
  }
  if (lengthOf(value) > categoryNameMaxLength) {
    return { value, error: `분류 이름은 ${categoryNameMaxLength}자까지 쓸 수 있습니다.` };
  }
  return { value, error: null };
}

export type CategoryResult =
  | { kind: "ok"; category: EquipmentCategory }
  | { kind: "invalid"; message: string }
  | { kind: "failed"; message: string };

/**
 * 저장 실패를 결과로 바꾼다. 이름 중복(category-name-taken)과 API의 입력 검증 오류는
 * 입력란의 오류(invalid)로, 그 밖은 화면 안내(failed)로 돌려준다.
 */
function toFailure(error: unknown, action: string): CategoryResult {
  if (error instanceof ApiError) {
    if (error.code === "category-name-taken") {
      return { kind: "invalid", message: describeError(error) };
    }
    if (error.code === "validation-failed") {
      const nameError = error.problem.errors?.find((item) => item.field === "name");
      if (nameError) return { kind: "invalid", message: nameError.message };
    }
    if (error.code === "not-found") {
      return { kind: "failed", message: "분류를 찾을 수 없습니다. 목록을 새로 불러오세요." };
    }
  }
  return { kind: "failed", message: `${action}에 실패했습니다. ${describeError(error)}` };
}

export async function addCategory(
  api: Pick<ApiClient, "createCategory">,
  input: string,
): Promise<CategoryResult> {
  const name = validateCategoryName(input);
  if (name.error) return { kind: "invalid", message: name.error };
  try {
    return { kind: "ok", category: await api.createCategory({ name: name.value }) };
  } catch (error) {
    return toFailure(error, "분류 추가");
  }
}

export async function renameCategory(
  api: Pick<ApiClient, "updateCategory">,
  id: string,
  input: string,
): Promise<CategoryResult> {
  const name = validateCategoryName(input);
  if (name.error) return { kind: "invalid", message: name.error };
  try {
    return { kind: "ok", category: await api.updateCategory(id, { name: name.value }) };
  } catch (error) {
    return toFailure(error, "분류 이름 수정");
  }
}

export type DeleteCategoryResult = { kind: "ok" } | { kind: "failed"; message: string };

export async function removeCategory(
  api: Pick<ApiClient, "deleteCategory">,
  id: string,
): Promise<DeleteCategoryResult> {
  try {
    await api.deleteCategory(id);
    return { kind: "ok" };
  } catch (error) {
    // 이미 지워진 분류(not-found)는 목록을 다시 받으면 사라지므로 이유만 알린다.
    // 사용 중인 분류(category-in-use)는 API 오류 문구가 이유와 해결 방법을 말한다.
    return { kind: "failed", message: `분류 삭제에 실패했습니다. ${describeError(error)}` };
  }
}
