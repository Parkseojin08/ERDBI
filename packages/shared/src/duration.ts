// 설정값의 기간 표기("60s", "15m", "1h", "7d")를 밀리초로 바꾼다.
// API(토큰·nonce 유효 시간)와 수집기(정합성 확인 간격·재연결 간격·노드 요청 시간 제한)가 같은 형식을 쓴다.

const DURATION_PATTERN = /^([1-9]\d*)([smhd])$/;

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** 형식 안내 예시. 오류 문구에 쓴다. */
export const DURATION_EXAMPLE = "60s, 15m, 1h, 7d";

/**
 * 기간 표기(양의 정수 + 단위 s·m·h·d)를 밀리초로 바꾼다.
 * 형식이 아니면 null이다. 오류 종류와 문구는 호출자(각 설정 읽기)가 정한다.
 */
export function parseDurationMs(value: string): number | null {
  const match = DURATION_PATTERN.exec(value);
  const amount = match?.[1];
  const unit = match?.[2] === undefined ? undefined : DURATION_UNITS_MS[match[2]];
  if (amount === undefined || unit === undefined) {
    return null;
  }
  return Number(amount) * unit;
}
