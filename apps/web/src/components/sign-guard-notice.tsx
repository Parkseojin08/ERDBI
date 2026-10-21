// 서명 자리 안내. 발급·수령·반납 버튼 자리에 버튼 대신 보인다(웹 앱 설계 5절·5.1).
// 끊김(disconnected)이면 끊김 안내와 "지갑 다시 연결" 버튼을,
// 체인 다름(wrong-chain)이면 전환 안내와 전환 버튼을 보인다. 서명할 수 있으면 null이다.
// 조회 화면은 지갑 없이 그대로 쓰고 로그아웃하지 않는다(확정 A).
import { useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { isRequiredChain, switchToRequiredChain } from "../wallet/chain.ts";
import { REQUIRED_CHAIN_ID } from "../wallet/config.ts";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "../wallet/connect.ts";
import { walletResultMessage } from "../wallet/messages.ts";
import {
  type SignButtonState,
  signBlockMessages,
  signBlockReason,
  signButtonState,
} from "../wallet/sign-guard.ts";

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
      <div className="stack">
        <p className="notice" role="status">
          {signBlockMessages.disconnected}
        </p>
        {connectors.length === 0 ? (
          <p className="notice">{NO_WALLET_MESSAGE}</p>
        ) : (
          <div className="actions">
            {connectors.map((connector) => (
              <button
                key={connector.uid}
                type="button"
                disabled={busy}
                onClick={() => {
                  void handleReconnect(connector);
                }}
              >
                지갑 다시 연결
              </button>
            ))}
          </div>
        )}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }

  if (!isRequiredChain(connection.chainId)) {
    return (
      <div className="stack">
        <p className="notice" role="status">
          {signBlockMessages["wrong-chain"]}
        </p>
        <div className="actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void handleSwitchChain();
            }}
          >
            로컬 네트워크로 전환
          </button>
        </div>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }

  return (
    <p className="notice" role="status">
      지갑의 네트워크가 로컬 네트워크(체인 ID {REQUIRED_CHAIN_ID})가 아닙니다.
    </p>
  );
}
