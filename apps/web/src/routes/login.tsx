import { useQueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { ME_QUERY_KEY, useMe } from "../features/auth/me.ts";
import { signInResultMessage } from "../features/auth/messages.ts";
import { signIn } from "../features/auth/sign-in.ts";
import { SignupForm } from "../features/auth/signup-form.tsx";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";
import { isRequiredChain, switchToRequiredChain } from "../wallet/chain.ts";
import { REQUIRED_CHAIN_ID } from "../wallet/config.ts";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "../wallet/connect.ts";
import { walletResultMessage } from "../wallet/messages.ts";

/** 로그인·가입 화면(웹 앱 설계 5절). 지갑 연결 → 네트워크 전환 → 서명 로그인 → 미가입이면 가입. */
export function LoginPage() {
  const config = useConfig();
  const queryClient = useQueryClient();
  const connection = useConnection();
  const connectors = selectableConnectors(useConnectors(), hasWindowEthereum());
  const me = useMe();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 버튼 동작 하나를 실행하고, 돌려준 안내 문구를 보인다. */
  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await action());
    } finally {
      setBusy(false);
    }
  }

  const handleConnect = (connector: Connector) =>
    run(async () => walletResultMessage(await connectWallet(config, connector), "지갑 연결"));

  const handleSwitchChain = () =>
    run(async () => walletResultMessage(await switchToRequiredChain(config), "네트워크 전환"));

  const handleSignIn = () =>
    run(async () => {
      const result = await signIn({ config, api, location: window.location });
      if (result.kind === "ok") await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      return signInResultMessage(result);
    });

  if (me.isPending) {
    return (
      <section className="card">
        <p>로그인 상태를 확인하는 중입니다.</p>
      </section>
    );
  }

  if (me.isError) {
    return (
      <section className="card stack">
        <h1>로그인</h1>
        <p className="error" role="alert">
          {describeError(me.error)}
        </p>
        <button
          type="button"
          onClick={() => {
            void me.refetch();
          }}
        >
          다시 확인
        </button>
      </section>
    );
  }

  if (me.data?.registered) {
    return <Navigate to="/" />;
  }

  if (me.data) {
    return (
      <section className="card stack">
        <h1>가입</h1>
        <p>
          로그인한 지갑 <span className="address">{me.data.address}</span>
        </p>
        <SignupForm />
      </section>
    );
  }

  const connected = connection.status === "connected";
  const chainReady = connected && isRequiredChain(connection.chainId);
  const step = !connected ? 1 : !chainReady ? 2 : 3;

  return (
    <section className="card stack">
      <h1>로그인</h1>
      <ol className="steps">
        {["지갑 연결", "로컬 네트워크 확인", "서명하여 로그인"].map((label, index) => (
          <li
            key={label}
            className={index + 1 === step ? "current" : index + 1 < step ? "done" : ""}
          >
            {label}
          </li>
        ))}
      </ol>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {connected && (
        <p>
          연결된 지갑 <span className="address">{connection.address}</span>
        </p>
      )}
      {step === 1 &&
        (connectors.length === 0 ? (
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
        ))}
      {step === 2 && (
        <>
          <p className="notice">
            지갑의 네트워크가 로컬 네트워크(체인 ID {REQUIRED_CHAIN_ID})가 아닙니다. 전환해야 서명할
            수 있습니다. 지갑에 로컬 네트워크가 없으면 추가를 함께 요청합니다.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void handleSwitchChain();
            }}
          >
            로컬 네트워크로 전환
          </button>
        </>
      )}
      {step === 3 && (
        <>
          <p className="muted">
            지갑에 로그인 메시지 서명을 요청합니다. 서명은 트랜잭션이 아니며 수수료가 들지 않습니다.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void handleSignIn();
            }}
          >
            서명하여 로그인
          </button>
        </>
      )}
    </section>
  );
}
