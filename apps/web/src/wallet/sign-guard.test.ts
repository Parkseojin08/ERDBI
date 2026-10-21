import { describe, expect, test } from "vitest";
import { signBlockReason, signButtonState } from "./sign-guard.ts";

const ADDRESS = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

describe("서명 버튼 자리", () => {
  test("연결돼 있고 체인이 31337이면 버튼을 보인다", () => {
    expect(signButtonState({ status: "connected", address: ADDRESS, chainId: 31337 })).toBe(
      "ready",
    );
  });

  test("끊겼으면 버튼 대신 안내를 보인다", () => {
    const wallet = { status: "disconnected" } as const;
    expect(signBlockReason(wallet)).toBe("disconnected");
    expect(signButtonState(wallet)).toBe("blocked");
  });

  test("체인이 다르면 버튼 대신 안내를 보인다", () => {
    const wallet = { status: "connected", address: ADDRESS, chainId: 1 } as const;
    expect(signBlockReason(wallet)).toBe("wrong-chain");
    expect(signButtonState(wallet)).toBe("blocked");
  });

  test("사용자가 다시 연결하는 중에는 안내를 유지한다", () => {
    expect(signButtonState({ status: "connecting" })).toBe("blocked");
  });

  test("화면을 열 때 이전 연결을 복구하는 중에는 버튼도 안내도 보이지 않는다", () => {
    expect(signButtonState({ status: "reconnecting" })).toBe("checking");
  });
});
