// 신청 목록의 부서 거름(관리자, 사용자 결정 2026-10-23: 입력된 부서 값으로 바로 거른다).
// 옵션은 대상자 select가 이미 불러오는 GET /api/users 결과의 부서 값으로 만든다(새 API 경로 없음).
// 앞뒤 공백을 없애고 같은 값은 하나로 모아 가나다순으로 둔다. 대여자 화면에는 select를 두지 않고
// department도 보내지 않는다(API도 대여자의 department는 무시한다).

import { requestDepartmentMaxLength, type UserSummary } from "../../lib/api-schema.ts";

/** 부서 select의 전체 옵션 값. 이 값이면 department를 보내지 않는다. */
export const ALL_DEPARTMENTS = "";

export interface DepartmentOption {
  value: string;
  label: string;
}

/**
 * 주소·select 값을 부서 거름 값으로 읽는다. 앞뒤 공백을 없앤 뒤 빈 값, 최대 글자 수(코드 포인트 기준,
 * DB VARCHAR(100)과 같은 기준)를 넘는 값, 문자열이 아닌 값은 undefined(전체)다.
 */
export function parseDepartmentFilter(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.includes("\u0000")) return undefined;
  return Array.from(trimmed).length <= requestDepartmentMaxLength ? trimmed : undefined;
}

/** 사용자 목록의 부서 값: 앞뒤 공백을 없애고, 빈 값을 빼고, 같은 값을 하나로 모아 가나다순으로 둔다. */
export function departmentNames(users: readonly Pick<UserSummary, "department">[]): string[] {
  const names = new Set<string>();
  for (const user of users) {
    const name = parseDepartmentFilter(user.department);
    if (name !== undefined) names.add(name);
  }
  return [...names].toSorted((a, b) => a.localeCompare(b, "ko"));
}

/**
 * 부서 select 옵션. 맨 앞은 "전체"다. 사용자 목록이 없으면(불러오는 중·실패) "전체"만 둔다.
 * 고른 부서가 옵션에 없으면(주소로 들어왔는데 그 부서 사용자가 탈퇴했거나 목록이 아직 없을 때)
 * 그 값을 옵션으로 더해 select 값이 옵션 밖으로 나가지 않게 한다.
 */
export function departmentFilterOptions(
  users: readonly Pick<UserSummary, "department">[] | undefined,
  selected: string | undefined,
): DepartmentOption[] {
  const options: DepartmentOption[] = [
    { value: ALL_DEPARTMENTS, label: "전체" },
    ...departmentNames(users ?? []).map((name) => ({ value: name, label: name })),
  ];
  if (selected !== undefined && !options.some((option) => option.value === selected)) {
    options.splice(1, 0, { value: selected, label: selected });
  }
  return options;
}
