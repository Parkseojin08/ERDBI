// 지갑 요청 결과의 안내 문구.

import type { WalletResult } from "./errors.ts";

export const WALLET_REJECTED_MESSAGE =
  "지갑에서 요청을 거부했습니다. 바뀐 것은 없습니다. 다시 시도할 수 있습니다.";

function reasonOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "shortMessage" in error) {
    return String(error.shortMessage);
  }
  return error instanceof Error ? error.message : String(error);
}

/** 지갑 요청 결과를 안내 문구로 바꾼다. 성공이면 null이다. */
export function walletResultMessage(result: WalletResult, action: string): string | null {
  if (result.kind === "ok") return null;
  if (result.kind === "rejected") return WALLET_REJECTED_MESSAGE;
  return `${action}에 실패했습니다. (${reasonOf(result.error)})`;
}
