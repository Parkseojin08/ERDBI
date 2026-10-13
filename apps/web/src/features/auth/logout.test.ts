import { expect, test, vi } from "vitest";
import { ApiUnreachableError } from "../../lib/api-client.ts";
import { logOut } from "./logout.ts";

test("로그아웃 요청이 성공하면 웹의 로그인 상태를 비운다", async () => {
  const order: string[] = [];
  const api = {
    logout: async () => {
      order.push("logout");
    },
  };
  const clearSession = () => {
    order.push("clear");
  };

  await expect(logOut({ api, clearSession })).resolves.toEqual({ kind: "ok" });
  expect(order).toEqual(["logout", "clear"]);
});

test("로그아웃 요청이 실패하면 상태를 그대로 두고 안내한다", async () => {
  const api = {
    logout: async () => {
      throw new ApiUnreachableError("API에 연결할 수 없다");
    },
  };
  const clearSession = vi.fn();

  const result = await logOut({ api, clearSession });

  expect(result).toEqual({
    kind: "failed",
    message:
      "로그아웃에 실패했습니다. API에 연결할 수 없습니다. API 서버가 켜져 있는지 확인하세요.",
  });
  expect(clearSession).not.toHaveBeenCalled();
});
