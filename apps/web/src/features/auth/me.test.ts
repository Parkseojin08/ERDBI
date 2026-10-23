import { expect, test } from "vitest";
import { ApiError, ApiUnreachableError } from "../../lib/api-client.ts";
import type { ErrorCode } from "../../lib/api-schema.ts";
import { fetchMe } from "./me.ts";

function apiError(status: number, code: ErrorCode): ApiError {
  return new ApiError({
    type: `urn:erbdi:problem:${code}`,
    title: code,
    status,
    instance: "/api/me",
    code,
  });
}

const me = {
  address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  registered: true,
  isAdmin: true,
  user: {
    id: "0199d4f0-0000-7000-8000-000000000001",
    name: "가",
    department: "나",
    contact: "010-1234-5678",
  },
};

test("로그인 상태면 내 정보를 돌려준다", async () => {
  await expect(fetchMe({ me: async () => me })).resolves.toEqual(me);
});

test("로그인이 없거나 갱신이 실패했으면 null이다", async () => {
  for (const code of ["unauthenticated", "refresh-token-invalid"] as const) {
    const client = {
      me: async () => {
        throw apiError(401, code);
      },
    };
    await expect(fetchMe(client)).resolves.toBeNull();
  }
});

test("그 밖의 오류는 로그아웃으로 보지 않고 그대로 던진다", async () => {
  const chainDown = {
    me: async () => {
      throw apiError(503, "chain-unavailable");
    },
  };
  await expect(fetchMe(chainDown)).rejects.toMatchObject({ code: "chain-unavailable" });

  const apiDown = {
    me: async () => {
      throw new ApiUnreachableError("API에 연결할 수 없다");
    },
  };
  await expect(fetchMe(apiDown)).rejects.toBeInstanceOf(ApiUnreachableError);
});

test("탈퇴한 계정(account-withdrawn)은 로그아웃 상태(null)로 본다", async () => {
  const withdrawn = {
    me: async () => {
      throw apiError(403, "account-withdrawn");
    },
  };
  await expect(fetchMe(withdrawn)).resolves.toBeNull();
});
