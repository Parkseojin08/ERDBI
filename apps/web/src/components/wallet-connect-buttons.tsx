// 지갑 연결 버튼 목록. 로그인 화면·신청 화면·서명 자리 안내가 같이 쓴다(지갑 설계 4절).
// 지갑이 여러 개면 버튼마다 지갑 이름을 붙여 사용자가 고르게 한다.
import type { Connector } from "wagmi";
import { connectButtonLabel } from "../wallet/connect.ts";

export function WalletConnectButtons({
  connectors,
  action,
  showName = true,
  busy,
  onConnect,
}: {
  connectors: readonly Connector[];
  /** 버튼 동작 이름. 예: "연결", "다시 연결". */
  action: string;
  /** 지갑 이름을 붙일지. 기본은 붙인다(기본 injected는 항상 "지갑"). */
  showName?: boolean;
  busy: boolean;
  onConnect: (connector: Connector) => void;
}) {
  return connectors.map((connector) => (
    <button
      key={connector.uid}
      type="button"
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        onConnect(connector);
      }}
    >
      {connectButtonLabel(connector, action, showName)}
    </button>
  ));
}
