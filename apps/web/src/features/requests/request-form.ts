// 신청 입력 검사와 요청(POST /api/requests). 신청 사유는 앞뒤 공백을 없앤 뒤 1자 이상이다.
// 최종 검사는 API가 하고, 여기서는 보내기 전에 미리 알려 준다.

import { type ApiClient, ApiError } from "@/lib/api-client.ts";
import type { RentalRequest } from "@/lib/api-schema.ts";
import { describeError } from "@/lib/error-messages.ts";

export function validateReason(input: string): { value: string; error: string | null } {
  const value = input.trim();
  if (value === "") {
    return { value, error: "신청 사유를 입력하세요. 공백만으로는 신청할 수 없습니다." };
  }
  return { value, error: null };
}

export type RequestSubmitResult =
  | { kind: "ok"; request: RentalRequest }
  | { kind: "invalid"; reason: string }
  | { kind: "not-found" }
  | { kind: "unavailable"; message: string }
  | { kind: "in-progress"; message: string }
  | { kind: "failed"; message: string };

export async function submitRequest(
  api: Pick<ApiClient, "createRequest">,
  input: { equipmentId: string; reason: string },
): Promise<RequestSubmitResult> {
  const reason = validateReason(input.reason);
  if (reason.error) return { kind: "invalid", reason: reason.error };
  try {
    const request = await api.createRequest({
      equipmentId: input.equipmentId,
      reason: reason.value,
    });
    return { kind: "ok", request };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === "not-found") return { kind: "not-found" };
      if (error.code === "equipment-unavailable") {
        return { kind: "unavailable", message: describeError(error) };
      }
      // 같은 장비에 진행 중(대기·발급·수령) 신청이 있으면 409. 화면은 내 신청 목록 링크를 붙인다.
      if (error.code === "request-in-progress") {
        return { kind: "in-progress", message: describeError(error) };
      }
      if (error.code === "validation-failed") {
        const item = error.problem.errors?.find((entry) => entry.field === "reason");
        if (item) return { kind: "invalid", reason: item.message };
      }
    }
    return { kind: "failed", message: `신청에 실패했습니다. ${describeError(error)}` };
  }
}
