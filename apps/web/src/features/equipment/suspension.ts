// 장비 사용 중지·재개(관리자). 사용 중지 여부(suspended)는 관리자 응답에만 있다.
// 대여자 응답에는 필드 자체가 없고 available: false(대여 불가)로만 보인다(사용자 결정: 대여자는 가능·불가만 본다).
// 그래서 화면은 suspended 필드가 있고 true일 때만 "사용 중지"를 보인다.

import type { ApiClient } from "../../lib/api-client.ts";
import { ApiError } from "../../lib/api-client.ts";
import type { Equipment } from "../../lib/api-schema.ts";
import { describeSuspendError } from "../../lib/error-messages.ts";

/** 관리자 화면의 사용 중지 표기. */
export const SUSPENDED_LABEL = "사용 중지";

/** 응답 값이 사용 중지 장비인지. 대여자 응답(필드 없음)은 늘 false다. */
export function isSuspended(value: object): boolean {
  return "suspended" in value && value.suspended === true;
}

export type EquipmentTagTone = "ok" | "neutral" | "pending";

/** 장비 목록·상세 응답에서 태그에 쓰는 값. suspended는 관리자 응답에만 있다. */
export interface EquipmentStatusInput {
  available: boolean;
  pending: boolean;
  suspended?: boolean;
}

export interface EquipmentTag {
  label: string;
  tone: EquipmentTagTone;
}

/**
 * 장비 목록·상세의 상태 태그. 글자가 상태를 말하고 색(tone)은 보조다.
 * 대여 가능·불가 → 사용 중지(관리자 응답일 때만) → 처리 중 순서다.
 */
export function equipmentStatusTags(item: EquipmentStatusInput): EquipmentTag[] {
  const tags: EquipmentTag[] = [
    item.available ? { label: "대여 가능", tone: "ok" } : { label: "대여 불가", tone: "neutral" },
  ];
  if (isSuspended(item)) tags.push({ label: SUSPENDED_LABEL, tone: "neutral" });
  if (item.pending) tags.push({ label: "처리 중", tone: "pending" });
  return tags;
}

/** 장비 상세의 신청 가능 여부와, 신청할 수 없을 때 화면에 글로 보일 이유. */
export interface RequestAvailability {
  canRequest: boolean;
  /** 신청할 수 없을 때의 이유 문구. 신청할 수 있으면 null이다. */
  reason: string | null;
}

/**
 * 장비 상세의 신청 버튼을 켤지 정한다. 대여 가능(available)일 때만 신청한다.
 * 대여자 응답에는 사용 중지·권한자 정보가 없으므로 대여 불가 이유를 하나로만 말한다(처리 중 여부는 말하지 않는다).
 * 관리자 응답이면 사용 중지, 대여권 있음을 구분해 말한다.
 */
export function requestAvailability(item: {
  available: boolean;
  suspended?: boolean;
  holder?: unknown;
}): RequestAvailability {
  if (item.available) return { canRequest: true, reason: null };
  if (isSuspended(item)) {
    return {
      canRequest: false,
      reason: "사용 중지된 장비라 신청할 수 없습니다. 사용을 재개하면 신청할 수 있습니다.",
    };
  }
  if (item.holder !== undefined && item.holder !== null) {
    return {
      canRequest: false,
      reason: "대여권이 발급된 장비라 신청할 수 없습니다. 반납 확인이 끝나면 신청할 수 있습니다.",
    };
  }
  return {
    canRequest: false,
    reason:
      "지금은 대여할 수 없는 장비라 신청할 수 없습니다. 대여 가능으로 바뀌면 신청할 수 있습니다.",
  };
}

export type SuspendResult =
  | { kind: "ok"; equipment: Equipment }
  | { kind: "failed"; message: string };

/** 장비를 사용 중지(suspend true)하거나 재개한다. 실패하면 화면 안내 문구를 돌려준다. */
export async function setEquipmentSuspended(
  api: Pick<ApiClient, "suspendEquipment" | "resumeEquipment">,
  id: string,
  suspend: boolean,
): Promise<SuspendResult> {
  try {
    const equipment = suspend ? await api.suspendEquipment(id) : await api.resumeEquipment(id);
    return { kind: "ok", equipment };
  } catch (error) {
    const action = suspend ? "사용 중지" : "사용 재개";
    // 대여권이 유효한 장비는 중지할 수 없다는 안내는 그 자체로 이유와 할 일을 말하므로 앞말을 붙이지 않는다.
    if (error instanceof ApiError && error.code === "equipment-badge-active") {
      return { kind: "failed", message: describeSuspendError(error) };
    }
    return { kind: "failed", message: `${action}에 실패했습니다. ${describeSuspendError(error)}` };
  }
}

/**
 * 신청 상세에서 발급을 사용 중지 때문에 막는지. 장비 상세(관리자 응답)의 suspended가 true이거나,
 * 발급 입력 조회가 equipment-suspended(409)로 거부됐으면 막는다.
 */
export function issueBlockedBySuspension(
  equipment: object | undefined,
  issueRejectedAsSuspended: boolean,
): boolean {
  return issueRejectedAsSuspended || (equipment !== undefined && isSuspended(equipment));
}
