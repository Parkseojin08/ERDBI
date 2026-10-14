// 진단 로그의 오류 요약과 출력 조건 시험. 화면 문구와 무관하다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { encodeErrorResult, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { errorSummary, logTxFailure, TX_LOG_PREFIX } from "./diagnostics.ts";

const RENTER: Hex = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

describe("트랜잭션 진단", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  test("오류 요약은 이름·짧은 메시지·cause 체인·해석된 에러 이름을 담는다", () => {
    const inner = new Error("inner reason");
    const outer = Object.assign(new Error("outer"), {
      shortMessage: "short text",
      details: "detail text",
      cause: Object.assign(inner, {
        data: encodeErrorResult({ abi: erbdiBadgeAbi, errorName: "NotAdmin", args: [RENTER] }),
      }),
    });

    const summary = errorSummary(outer);

    expect(summary.shortMessage).toBe("short text");
    expect(summary.details).toBe("detail text");
    expect(summary.causeMessages).toEqual(["outer", "inner reason"]);
    expect(summary.decodedError).toBe("NotAdmin");
  });

  test("값이 없는 오류도 요약할 수 있다", () => {
    expect(errorSummary("plain")).toMatchObject({ causeMessages: ["plain"], decodedError: null });
    expect(errorSummary(undefined)).toMatchObject({ causeMessages: [], decodedError: null });
  });

  test("개발 모드에서는 접두어와 인자, 원래 오류 객체를 콘솔에 남긴다", () => {
    const error = new Error("boom");

    logTxFailure("receive", error, { badgeId: "9" });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const args = errorSpy.mock.calls[0] ?? [];
    expect(args[0]).toBe(`${TX_LOG_PREFIX} receive 실패`);
    expect(args[1]).toMatchObject({ context: { badgeId: "9" } });
    expect(args[2]).toBe(error);
  });
});
