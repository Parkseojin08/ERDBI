import { describe, expect, test, vi } from "vitest";
import type { PageQuery } from "../../lib/api-client.ts";
import type { UserPage, UserSummary } from "../../lib/api-schema.ts";
import {
  listAllUsers,
  missingRenterOption,
  renterOptionLabel,
  requestListQuery,
  USER_PAGE_SIZE,
} from "./renters.ts";
import { emptyRequestMessage, parseRequestSearch, requestFilterSearch } from "./status.ts";

function user(index: number): UserSummary {
  const hex = index.toString(16).padStart(12, "0");
  return { id: `0199d4f0-0000-7000-8000-${hex}`, name: `사용자${index}`, department: "개발" };
}

/** total명을 size씩 나눠 주는 가짜 GET /api/users. */
function usersApi(total: number) {
  const all = Array.from({ length: total }, (_, index) => user(index + 1));
  return {
    listUsers: vi.fn(async (query: PageQuery = {}): Promise<UserPage> => {
      const page = query.page ?? 1;
      const size = query.size ?? 20;
      return { items: all.slice((page - 1) * size, page * size), total, page, size };
    }),
  };
}

describe("대상자 옵션", () => {
  test("한 쪽이면 한 번만 부르고 쪽 크기는 상한 100이다", async () => {
    const api = usersApi(3);
    const users = await listAllUsers(api);
    expect(users).toHaveLength(3);
    expect(api.listUsers).toHaveBeenCalledTimes(1);
    expect(api.listUsers).toHaveBeenCalledWith({ page: 1, size: USER_PAGE_SIZE });
    expect(USER_PAGE_SIZE).toBe(100);
  });

  test("여러 쪽이면 모두 불러온다", async () => {
    const api = usersApi(250);
    const users = await listAllUsers(api);
    expect(users).toHaveLength(250);
    expect(users.at(-1)?.id).toBe(user(250).id);
    expect(api.listUsers.mock.calls.map(([query]) => query?.page)).toEqual([1, 2, 3]);
  });

  test("딱 100명이면 두 번째 쪽을 부르지 않는다", async () => {
    const api = usersApi(100);
    await listAllUsers(api);
    expect(api.listUsers).toHaveBeenCalledTimes(1);
  });

  test("사용자가 없으면 빈 목록이다", async () => {
    expect(await listAllUsers(usersApi(0))).toEqual([]);
  });

  test("받는 중 total보다 적게 와도(빈 쪽) 멈춘다", async () => {
    const api = {
      listUsers: vi.fn(async (query: PageQuery = {}) => ({
        items: query.page === 1 ? [user(1)] : [],
        total: 500,
        page: query.page ?? 1,
        size: 100,
      })),
    };
    expect(await listAllUsers(api)).toHaveLength(1);
    expect(api.listUsers).toHaveBeenCalledTimes(2);
  });

  test("옵션 글자에 부서를 함께 적는다", () => {
    expect(renterOptionLabel(user(1))).toBe("사용자1 (개발)");
  });
});

describe("신청 목록 쿼리", () => {
  const renterId = user(7).id;

  test("관리자가 대상자를 고르면 renterId를 보낸다", () => {
    expect(
      requestListQuery({ isAdmin: true, status: "RENTED", renterId, page: 2, size: 20 }),
    ).toEqual({ status: "RENTED", renterId, page: 2, size: 20 });
  });

  test("관리자가 전체(ALL)면 renterId를 보내지 않는다", () => {
    expect(requestListQuery({ isAdmin: true, page: 1, size: 20 })).toEqual({ page: 1, size: 20 });
  });

  test("대여자는 주소에 renterId가 있어도 보내지 않는다", () => {
    expect(requestListQuery({ isAdmin: false, renterId, page: 1, size: 20 })).toEqual({
      page: 1,
      size: 20,
    });
  });

  test("주소의 renterId는 UUID 형식만 받고 소문자로 바꾼다", () => {
    expect(parseRequestSearch({ renterId: renterId.toUpperCase() })).toEqual({ renterId });
    expect(parseRequestSearch({ renterId: "abc" })).toEqual({});
    expect(parseRequestSearch({ renterId: 3 })).toEqual({});
    expect(parseRequestSearch({ status: "ISSUED", renterId, page: "2" })).toEqual({
      status: "ISSUED",
      renterId,
      page: 2,
    });
  });

  test("관리자가 부서를 고르면 department를 보내고 상태·대상자와 함께 쓴다", () => {
    expect(
      requestListQuery({
        isAdmin: true,
        status: "ISSUED",
        renterId,
        department: "개발팀",
        page: 1,
        size: 20,
      }),
    ).toEqual({ status: "ISSUED", renterId, department: "개발팀", page: 1, size: 20 });
  });

  test("대여자는 주소에 department가 있어도 보내지 않는다", () => {
    expect(
      requestListQuery({
        isAdmin: false,
        status: "RENTED",
        department: "개발팀",
        page: 1,
        size: 20,
      }),
    ).toEqual({ status: "RENTED", page: 1, size: 20 });
  });

  test("주소의 department는 앞뒤 공백을 없애 받고 빈 값·너무 긴 값은 버린다", () => {
    expect(parseRequestSearch({ department: "  개발팀 " })).toEqual({ department: "개발팀" });
    expect(parseRequestSearch({ department: "   " })).toEqual({});
    expect(parseRequestSearch({ department: "가".repeat(101) })).toEqual({});
    expect(parseRequestSearch({ department: 123 })).toEqual({});
    expect(
      parseRequestSearch({ status: "RENTED", renterId, department: "123", page: "3" }),
    ).toEqual({ status: "RENTED", renterId, department: "123", page: 3 });
  });

  test("거름을 바꾸면 쪽 번호를 지우고(1쪽) 값이 없는 거름은 뺀다", () => {
    expect(requestFilterSearch({ status: "RENTED", renterId, department: "개발팀" })).toEqual({
      status: "RENTED",
      renterId,
      department: "개발팀",
    });
    expect(requestFilterSearch({ department: " 개발팀 " })).toEqual({ department: "개발팀" });
    expect(requestFilterSearch({ status: undefined, renterId: undefined, department: "" })).toEqual(
      {},
    );
    // 쪽 번호가 있는 검색 값을 넘겨도 결과에 남지 않는다.
    const withPage = { department: "개발팀", page: 3 };
    expect(requestFilterSearch(withPage)).toEqual({ department: "개발팀" });
  });

  test("거른 결과가 비면 거름에 맞는 안내 문구를 쓴다", () => {
    const base = { isAdmin: true, status: undefined, renterId: undefined, department: undefined };
    expect(emptyRequestMessage({ ...base, department: "개발팀" })).toBe(
      "이 부서의 신청이 없습니다. 부서나 상태를 바꿔 보세요.",
    );
    expect(emptyRequestMessage({ ...base, department: "개발팀", status: "RENTED" })).toBe(
      "이 부서의 신청이 없습니다. 부서나 상태를 바꿔 보세요.",
    );
    expect(emptyRequestMessage({ ...base, renterId, department: "개발팀" })).toBe(
      "이 대상자·부서의 신청이 없습니다. 대상자, 부서, 상태를 바꿔 보세요.",
    );
    expect(emptyRequestMessage({ ...base, renterId })).toBe(
      "이 대상자의 신청이 없습니다. 대상자나 상태를 바꿔 보세요.",
    );
    expect(emptyRequestMessage({ ...base, status: "RENTED" })).toBe(
      "이 상태의 신청이 없습니다. 다른 상태를 골라 보세요.",
    );
    expect(emptyRequestMessage(base)).toBe("아직 접수된 신청이 없습니다.");
    expect(emptyRequestMessage({ ...base, isAdmin: false })).toBe("아직 신청한 장비가 없습니다.");
  });

  test("고른 대상자가 옵션에 없으면 따로 옵션을 둔다", () => {
    expect(missingRenterOption(undefined, [])).toBeNull();
    expect(missingRenterOption(renterId, [user(7)])).toBeNull();
    expect(missingRenterOption(renterId, [user(1)])).toEqual({
      value: renterId,
      label: "목록에 없는 대상자",
    });
    expect(missingRenterOption(renterId, undefined)).toEqual({
      value: renterId,
      label: "선택한 대상자",
    });
  });
});
