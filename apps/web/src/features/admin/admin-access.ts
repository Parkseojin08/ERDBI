// 관리자 화면 접근 판정. 관리자 여부는 GET /api/me의 isAdmin(API가 컨트랙트에서 읽은 값)을 쓴다.
// 화면을 그리기 전에 판정하고, 판정이 끝나기 전에는 관리자 화면을 그리지 않는다(관리자 데이터도 요청하지 않는다).
// 최종 권한 검사는 API가 요청마다 한다. 여기서는 화면을 고르는 일만 한다.

import type { MeResponse } from "../../lib/api-schema.ts";

export type RegisteredMe = MeResponse & { registered: true };

export type AdminAccess =
  /** 이 화면을 연 뒤 내 정보를 아직 다시 받지 않았다. 이전 값이 있어도 관리자 화면을 보이지 않는다. */
  | { kind: "checking" }
  /** 로그인하지 않았거나 가입 전이다. 로그인 흐름으로 보낸다. */
  | { kind: "login" }
  /** 가입한 사용자지만 관리자가 아니다. */
  | { kind: "denied" }
  /** 판정에 실패했다(노드 장애 503, API 연결 실패 등). 권한 없음과 구분해 안내한다. */
  | { kind: "failed"; error: unknown }
  | { kind: "granted"; me: RegisteredMe };

export interface AdminAccessInput {
  /** 이 화면을 연 뒤 내 정보 조회가 한 번 이상 끝났는가. */
  checked: boolean;
  /** 마지막 조회가 실패했으면 그 오류, 아니면 null. */
  error: unknown;
  /** 내 정보. null이면 로그아웃 상태다. */
  me: MeResponse | null | undefined;
}

export function decideAdminAccess({ checked, error, me }: AdminAccessInput): AdminAccess {
  if (!checked) return { kind: "checking" };
  if (error !== null && error !== undefined) return { kind: "failed", error };
  if (!me?.registered) return { kind: "login" };
  if (!me.isAdmin) return { kind: "denied" };
  return { kind: "granted", me: { ...me, registered: true } };
}
