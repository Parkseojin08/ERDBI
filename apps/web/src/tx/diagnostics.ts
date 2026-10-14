// 트랜잭션 오류의 개발 모드 진단 로그(콘솔 전용). 화면 문구와 매핑은 바꾸지 않는다.
// 이미 받은 오류 객체만 풀어 쓴다. 노드·컨트랙트를 읽지 않는다.
// 프로덕션 빌드에서는 import.meta.env.DEV가 false라 호출이 아무 일도 하지 않는다.
import { revertErrorName } from "./revert.ts";

/** 콘솔에서 찾을 접두어. 개발자 도구 필터에 "[erbdi-tx]"를 넣는다. */
export const TX_LOG_PREFIX = "[erbdi-tx]";

const MAX_DEPTH = 10;

type DiagnosticKey = "name" | "code" | "message" | "shortMessage" | "details" | "cause";

function fieldOf(value: unknown, key: DiagnosticKey): unknown {
  if (typeof value === "object" && value !== null && key in value) {
    const field: unknown = Reflect.get(value, key);
    return field;
  }
  return undefined;
}

function messageOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  const message = fieldOf(value, "message");
  return typeof message === "string" ? message : undefined;
}

/** 오류 객체에서 진단에 쓸 항목만 뽑는다. 값이 없으면 undefined다. */
export function errorSummary(error: unknown) {
  const causeMessages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < MAX_DEPTH && current !== undefined && current !== null; depth += 1) {
    const message = messageOf(current);
    if (message !== undefined) causeMessages.push(message);
    current = fieldOf(current, "cause");
  }
  return {
    name: fieldOf(error, "name"),
    code: fieldOf(error, "code"),
    shortMessage: fieldOf(error, "shortMessage"),
    details: fieldOf(error, "details"),
    decodedError: revertErrorName(error),
    causeMessages,
  };
}

/**
 * 트랜잭션 요청 실패를 콘솔에 남긴다. 개발 모드에서만 출력한다.
 * where는 동작(issue·receive·return) 또는 화면 이름, context는 요청 인자다.
 */
export function logTxFailure(
  where: string,
  error: unknown,
  context: Record<string, unknown> = {},
): void {
  if (import.meta.env.DEV) {
    console.error(
      `${TX_LOG_PREFIX} ${where} 실패`,
      { context, summary: errorSummary(error) },
      error,
    );
  }
}
