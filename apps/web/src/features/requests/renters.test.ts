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
import { parseRequestSearch } from "./status.ts";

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
