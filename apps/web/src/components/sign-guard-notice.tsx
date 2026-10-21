// 서명 자리 안내. 발급·수령·반납 버튼 자리에 버튼 대신 보인다(웹 앱 설계 5절·5.1).
// 끊김(disconnected)이면 끊김 안내와 "지갑 다시 연결" 버튼을,
// 체인 다름(wrong-chain)이면 전환 안내와 전환 버튼을 보인다. 서명할 수 있으면 null이다.
// 조회 화면은 지갑 없이 그대로 쓰고 로그아웃하지 않는다(확정 A).
import { useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { switchToRequiredChain } from "../wallet/chain.ts";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "../wallet/connect.ts";
import { walletResultMessage } from "../wallet/messages.ts";
import {
  type SignButtonState,
  signBlockMessages,
  signBlockReason,
  signButtonState,
} from "../wallet/sign-guard.ts";
import feedback from "./ui/feedback.module.css";
import layout from "./ui/layout.module.css";
import { WalletConnectButtons } from "./wallet-connect-buttons.tsx";

const NO_WALLET_MESSAGE =
  "브라우저에서 지갑을 찾지 못했습니다. MetaMask 확장을 설치하고 켠 뒤 다시 시도하세요.";

/** 발급·수령·반납 버튼 자리의 상태. ready일 때만 버튼을 보인다. */
export function useSignButtonState(): SignButtonState {
  return signButtonState(useConnection());
}

/** 서명을 막는 상태의 안내와 버튼. 서명할 수 있으면 null이다. */
export function SignGuardNotice() {
  const config = useConfig();
  const connection = useConnection();
  const connectors = selectableConnectors(useConnectors(), hasWindowEthereum());
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reason = signBlockReason(connection);

  if (reason === null) return null;

  async function handleReconnect(connector: Connector) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(walletResultMessage(await connectWallet(config, connector), "지갑 다시 연결"));
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchChain() {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(walletResultMessage(await switchToRequiredChain(config), "네트워크 전환"));
    } finally {
      setBusy(false);
    }
  }

  if (reason === "disconnected") {
    return (
      <div className={layout.stack}>
        <p className={feedback.notice} role="status">
          {signBlockMessages.disconnected}
        </p>
        {connectors.length === 0 ? (
          <p className={feedback.notice}>{NO_WALLET_MESSAGE}</p>
        ) : (
          <div className={layout.actions}>
            <WalletConnectButtons
              connectors={connectors}
              action="다시 연결"
              showName={connectors.length > 1}
              busy={busy}
              onConnect={(connector) => {
                void handleReconnect(connector);
              }}
            />
          </div>
        )}
        {notice && (
          <p className={feedback.notice} role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }

  // 여기서 reason은 "wrong-chain"뿐이다(signBlockReason).
  return (
    <div className={layout.stack}>
      <p className={feedback.notice} role="status">
        {signBlockMessages["wrong-chain"]}
      </p>
      <div className={layout.actions}>
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => {
            void handleSwitchChain();
          }}
        >
          로컬 네트워크로 전환
        </button>
      </div>
      {notice && (
        <p className={feedback.notice} role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
