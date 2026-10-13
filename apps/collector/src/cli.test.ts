// 수동 옵션 읽기를 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import { CliError, hasManualOptions, parseArgs } from "./cli.ts";

describe("parseArgs", () => {
  test("옵션이 없으면 수동 절차가 없다", () => {
    expect(hasManualOptions(parseArgs([]))).toBe(false);
  });

  test("배지 지정 복구를 읽는다", () => {
    expect(parseArgs(["--restore-badge", "7"])).toEqual({
      restoreBadgeId: 7n,
      rescanFrom: null,
      rescanTo: null,
    });
  });

  test("블록 범위 재수집을 읽는다", () => {
    expect(parseArgs(["--rescan", "0-100"])).toEqual({
      restoreBadgeId: null,
      rescanFrom: 0,
      rescanTo: 100,
    });
  });

  test("형식이 틀리면 실패한다", () => {
    expect(() => parseArgs(["--restore-badge"])).toThrow(CliError);
    expect(() => parseArgs(["--restore-badge", "abc"])).toThrow(CliError);
    expect(() => parseArgs(["--rescan", "100"])).toThrow(CliError);
    expect(() => parseArgs(["--rescan", "100-0"])).toThrow(CliError);
    expect(() => parseArgs(["--unknown"])).toThrow(CliError);
  });
});
