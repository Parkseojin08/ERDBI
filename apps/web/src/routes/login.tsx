import { useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "../wallet/connect.ts";
import { walletResultMessage } from "../wallet/messages.ts";

/** 로그인·가입 화면(웹 앱 설계 5절). */
export function LoginPage() {
  const config = useConfig();
  const connection = useConnection();
  const connectors = selectableConnectors(useConnectors(), hasWindowEthereum());
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleConnect(connector: Connector) {
    setBusy(true);
    setNotice(null);
    const result = await connectWallet(config, connector);
    setNotice(walletResultMessage(result, "지갑 연결"));
    setBusy(false);
  }

  return (
    <section className="card stack">
      <h1>로그인</h1>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {connection.status === "connected" ? (
        <p>
          연결된 지갑 <span className="address">{connection.address}</span>
        </p>
      ) : connectors.length === 0 ? (
        <p className="notice">
          브라우저에서 지갑을 찾지 못했습니다. MetaMask 확장을 설치하고 켠 뒤 이 화면을 새로
          고치세요.
        </p>
      ) : (
        connectors.map((connector) => (
          <button
            key={connector.uid}
            type="button"
            disabled={busy}
            onClick={() => {
              void handleConnect(connector);
            }}
          >
            {connector.id === "injected" ? "지갑 연결" : `${connector.name} 연결`}
          </button>
        ))
      )}
    </section>
  );
}
