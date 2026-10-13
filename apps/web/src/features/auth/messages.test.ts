import { expect, test } from "vitest";
import { accountSwitchMessage, SIGN_REJECTED_MESSAGE, signInResultMessage } from "./messages.ts";

const address = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";

test("서명 로그인 결과의 안내: 성공은 없음, 거부는 상태가 그대로임을 알린다", () => {
  expect(signInResultMessage({ kind: "ok", login: { address, registered: true } })).toBeNull();
  expect(signInResultMessage({ kind: "rejected" })).toBe(SIGN_REJECTED_MESSAGE);
  expect(signInResultMessage({ kind: "blocked", reason: "wrong-chain" })).toContain("31337");
  expect(signInResultMessage({ kind: "blocked", reason: "disconnected" })).toContain("연결");
  expect(signInResultMessage({ kind: "failed", error: new Error("x") })).toBe(
    "로그인에 실패했습니다. x",
  );
});

test("계정 바뀜의 안내: 다시 로그인함, 서명 거부, 로그아웃 실패를 구분한다", () => {
  const ok = { kind: "ok" } as const;
  expect(
    accountSwitchMessage({
      address,
      logout: ok,
      signIn: { kind: "ok", login: { address, registered: true } },
    }),
  ).toBe(`지갑 계정이 바뀌어 로그아웃한 뒤 새 계정(${address})으로 다시 로그인했습니다.`);
  expect(accountSwitchMessage({ address, logout: ok, signIn: { kind: "rejected" } })).toBe(
    `지갑 계정이 바뀌어 로그아웃했습니다. ${SIGN_REJECTED_MESSAGE}`,
  );
  expect(
    accountSwitchMessage({
      address,
      logout: { kind: "failed", message: "로그아웃에 실패했습니다." },
      signIn: null,
    }),
  ).toBe("지갑 계정이 바뀌었지만 로그아웃하지 못했습니다. 로그아웃에 실패했습니다.");
});
