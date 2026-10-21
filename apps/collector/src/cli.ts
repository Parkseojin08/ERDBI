// 수동 절차 옵션(수집기 문서 7.2). 옵션 이름·형식은 저장소 CLAUDE.md "명령어" 절에 적은 것이다.
// 수집기를 멈추고 수동 옵션을 붙여 다시 시작해 실행한다. 6.1을 마친 뒤 평상시 전에 하고,
// 그동안 온 알림은 쌓아 둔다. 별도 도구로 돌리지 않는다(잠금·토큰 확인 밖 쓰기 방지).
export interface ManualOptions {
  /** 상태 복구 대상 배지. 없으면 null이다. */
  readonly restoreBadgeId: bigint | null;
  /** 이력 재수집 범위. 없으면 null이다. */
  readonly rescanFrom: number | null;
  readonly rescanTo: number | null;
}

export class CliError extends Error {
  override readonly name = "CliError";
}

/** `node src/main.ts [옵션]` 인자를 읽는다. `--restore-badge <배지>`, `--rescan <시작>-<끝>`. */
export function parseArgs(argv: readonly string[]): ManualOptions {
  let restoreBadgeId: bigint | null = null;
  let rescanFrom: number | null = null;
  let rescanTo: number | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--restore-badge") {
      const value = argv[index + 1];
      if (value === undefined || !/^\d+$/.test(value)) {
        throw new CliError("--restore-badge <배지 식별자> 형식이 아니다");
      }
      restoreBadgeId = BigInt(value);
      index += 1;
    } else if (arg === "--rescan") {
      const value = argv[index + 1];
      const match = /^(\d+)-(\d+)$/.exec(value ?? "");
      if (match === null) {
        throw new CliError("--rescan <시작 블록>-<끝 블록> 형식이 아니다(예: --rescan 0-100)");
      }
      rescanFrom = Number(match[1]);
      rescanTo = Number(match[2]);
      if (rescanTo < rescanFrom) {
        throw new CliError("--rescan 끝 블록이 시작 블록보다 앞이다");
      }
      index += 1;
    } else {
      throw new CliError(`모르는 옵션이다: ${arg}`);
    }
  }
  return { restoreBadgeId, rescanFrom, rescanTo };
}

/** 수동 절차가 있는지 여부. */
export function hasManualOptions(options: ManualOptions): boolean {
  return options.restoreBadgeId !== null || options.rescanFrom !== null;
}
