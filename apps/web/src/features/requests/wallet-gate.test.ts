import { describe, expect, test, vi } from "vitest";
import { requireWalletForRequest, WALLET_REQUIRED_ALERT } from "./wallet-gate.ts";

describe("신청 전 지갑 확인", () => {
  test("연결돼 있으면 안내와 연결 창 없이 신청을 진행한다", async () => {
    const alert = vi.fn();
    const connect = vi.fn(async () => null);
    await expect(requireWalletForRequest({ connected: true, alert, connect })).resolves.toEqual({
      proceed: true,
    });
    expect(alert).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  test("연결이 없으면 alert를 먼저 띄우고 그 뒤 연결 창을 연다", async () => {
    const order: string[] = [];
    const alert = vi.fn((message: string) => {
      order.push(`alert:${message}`);
    });
    const connect = vi.fn(async () => {
      order.push("connect");
      return null;
    });
    const result = await requireWalletForRequest({ connected: false, alert, connect });
    expect(result).toEqual({ proceed: false, notice: null });
    expect(alert).toHaveBeenCalledWith("지갑을 연결해 주세요.");
    expect(WALLET_REQUIRED_ALERT).toBe("지갑을 연결해 주세요.");
    expect(order).toEqual([`alert:${WALLET_REQUIRED_ALERT}`, "connect"]);
  });

  test("연결 결과 안내 문구를 돌려주고 신청은 진행하지 않는다", async () => {
    const result = await requireWalletForRequest({
      connected: false,
      alert: () => {},
      connect: async () => "지갑에서 요청을 거부했습니다.",
    });
    expect(result).toEqual({ proceed: false, notice: "지갑에서 요청을 거부했습니다." });
  });
});
