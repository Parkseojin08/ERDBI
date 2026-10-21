// 신청 전 지갑 연결 확인. 연결이 없으면 신청을 보내지 않고 안내 뒤 연결 창을 연다.
// 화면(request-new.tsx)이 지갑 상태와 연결 함수를 넘기고, 이 함수는 순서만 정한다.

export const WALLET_REQUIRED_ALERT = "지갑을 연결해 주세요.";

export const NO_WALLET_NOTICE =
  "브라우저에서 지갑을 찾지 못했습니다. MetaMask 확장을 설치하고 켠 뒤 다시 신청하세요.";

/** 지갑이 여러 개일 때 연결 창 대신 보이는 안내. 사용자가 지갑을 고른 뒤 다시 신청한다. */
export const CHOOSE_WALLET_NOTICE = "연결할 지갑을 고른 뒤 다시 신청하세요.";

export type WalletGateDeps = {
  /** 지갑 상태가 connected인지. */
  connected: boolean;
  /** 안내 창(window.alert). 확인을 누른 뒤 연결 창을 연다. */
  alert: (message: string) => void;
  /** 지갑 연결 창을 열고 결과 안내 문구를 돌려준다. 성공이면 null이다. */
  connect: () => Promise<string | null>;
};

export type WalletGateResult = { proceed: true } | { proceed: false; notice: string | null };

/**
 * 연결돼 있으면 신청을 진행한다(proceed). 연결이 없으면 alert를 띄우고,
 * 확인 뒤 연결 창을 연 결과를 안내 문구로 돌려준다. 신청은 보내지 않는다.
 */
export async function requireWalletForRequest(deps: WalletGateDeps): Promise<WalletGateResult> {
  if (deps.connected) return { proceed: true };
  deps.alert(WALLET_REQUIRED_ALERT);
  return { proceed: false, notice: await deps.connect() };
}
