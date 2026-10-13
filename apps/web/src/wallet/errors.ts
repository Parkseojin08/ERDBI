// 지갑 오류 판별(지갑 설계 4절).

/** EIP-1193: 사용자가 요청을 거부했다. */
export const USER_REJECTED_CODE = 4001;

function codeOf(error: object): unknown {
  return "code" in error ? error.code : undefined;
}

function causeOf(error: object): unknown {
  return "cause" in error ? error.cause : undefined;
}

/**
 * 사용자가 지갑에서 거부한 오류(4001)인지 본다.
 * viem·wagmi가 원래 오류를 cause로 감싸므로 cause를 따라가며 찾는다.
 */
export function isUserRejection(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 10; depth += 1) {
    if (typeof current !== "object" || current === null) return false;
    if (codeOf(current) === USER_REJECTED_CODE) return true;
    current = causeOf(current);
  }
  return false;
}

/** 지갑 요청의 결과. 거부(4001)는 실패와 구분한다. 거부는 안내만 하고 상태를 바꾸지 않는다. */
export type WalletResult =
  | { kind: "ok" }
  | { kind: "rejected" }
  | { kind: "failed"; error: unknown };

/** 지갑 요청을 실행하고 결과를 분류한다. */
export async function runWalletRequest(request: () => Promise<unknown>): Promise<WalletResult> {
  try {
    await request();
    return { kind: "ok" };
  } catch (error) {
    if (isUserRejection(error)) return { kind: "rejected" };
    return { kind: "failed", error };
  }
}
