// 트랜잭션 설정값(VITE_로 시작하는 값만 웹에 노출된다).
// 컨트랙트 주소는 설정값이다(화면 값이 아니라 노드를 읽는 데 쓰지 않는다).
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";

/** 처리 중일 때 상태 확인 간격. VITE_TX_STATUS_INTERVAL(기본 1s). */
export function txStatusIntervalMs(
  env: Record<string, string | undefined> = import.meta.env,
): number {
  const raw = (env.VITE_TX_STATUS_INTERVAL ?? "1s").trim();
  const match = /^([1-9]\d*)(ms|s)$/.exec(raw);
  if (match === null) return 1000;
  const value = Number(match[1]);
  return match[2] === "s" ? value * 1000 : value;
}

/** 대여권 컨트랙트 주소. VITE_CONTRACT_ADDRESS(소문자 0x 42자). */
export function contractAddress(
  env: Record<string, string | undefined> = import.meta.env,
): LowercaseAddress {
  try {
    return normalizeAddress((env.VITE_CONTRACT_ADDRESS ?? "").trim());
  } catch {
    throw new Error("VITE_CONTRACT_ADDRESS: 소문자 0x 주소(42자)로 apps/web/.env에 둔다");
  }
}
