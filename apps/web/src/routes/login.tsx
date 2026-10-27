import { Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { Page, PageBody, PageHeader, PageMessage } from "../components/page/page.tsx";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { WalletConnectButtons } from "../components/wallet-connect-buttons.tsx";
import { useMe } from "../features/auth/me.ts";
import { signInResultMessage } from "../features/auth/messages.ts";
import { setSessionNotice, signInSession } from "../features/auth/session.ts";
import { SignupForm } from "../features/auth/signup/signup-form.tsx";
import { describeError } from "../lib/error-messages.ts";
import { isRequiredChain, switchToRequiredChain } from "../wallet/chain.ts";
import { REQUIRED_CHAIN_ID } from "../wallet/config.ts";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "../wallet/connect.ts";
import { walletResultMessage } from "../wallet/messages.ts";

/** 로그인·가입 화면(웹 앱 설계 5절). 지갑 연결 → 네트워크 전환 → 서명 로그인 → 미가입이면 가입. */
export function LoginPage() {
  const config = useConfig();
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
      setSessionNotice(null);
      return signInResultMessage(await signInSession());
    });

  if (me.isPending) {
    return (
      <PageMessage busy>
        <p role="status">로그인 상태를 확인하는 중입니다.</p>
      </PageMessage>
    );
  }

  if (me.isError) {
    return (
      <Page labelledBy="login-title">
        <PageHeader title="로그인" titleId="login-title" />
        <PageBody>
          <p className={feedback.error} role="alert">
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
        </PageBody>
      </Page>
    );
  }

  if (me.data?.registered) {
    return <Navigate to="/" />;
  }

  if (me.data) {
    return (
      <Page labelledBy="signup-title">
        <PageHeader title="가입" titleId="signup-title" />
        <PageBody>
          <dl className={records.info}>
            <dt>로그인한 지갑</dt>
            <dd>
              <span className={records.address}>{me.data.address}</span>
            </dd>
          </dl>
          <SignupForm />
        </PageBody>
      </Page>
    );
  }

  const connected = connection.status === "connected";
  const chainReady = connected && isRequiredChain(connection.chainId);
  const step = !connected ? 1 : !chainReady ? 2 : 3;

  return (
    <Page labelledBy="login-title">
      <PageHeader title="로그인" titleId="login-title" />
      <PageBody>
        <ol className={layout.steps}>
          {["지갑 연결", "로컬 네트워크 확인", "서명하여 로그인"].map((label, index) => (
            <li
              key={label}
              className={
                index + 1 === step ? layout.current : index + 1 < step ? layout.done : undefined
              }
            >
              {label}
            </li>
          ))}
        </ol>
        {notice && (
          <p className={feedback.notice} role="status">
            {notice}
          </p>
        )}
        {connected && (
          <p>
            연결된 지갑 <span className={records.address}>{connection.address}</span>
          </p>
        )}
        {step === 1 &&
          (connectors.length === 0 ? (
            <p className={feedback.notice}>
              브라우저에서 지갑을 찾지 못했습니다. MetaMask 확장을 설치하고 켠 뒤 이 화면을 새로
              고치세요.
            </p>
          ) : (
            <WalletConnectButtons
              connectors={connectors}
              action="연결"
              busy={busy}
              onConnect={(connector) => {
                void handleConnect(connector);
              }}
            />
          ))}
        {step === 2 && (
          <>
            <p className={feedback.notice}>
              지갑의 네트워크가 로컬 네트워크(체인 ID {REQUIRED_CHAIN_ID})가 아닙니다. 전환해야
              서명할 수 있습니다. 지갑에 로컬 네트워크가 없으면 추가를 함께 요청합니다.
            </p>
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
          </>
        )}
        {step === 3 && (
          <>
            <p className={feedback.muted}>
              지갑에 로그인 메시지 서명을 요청합니다. 서명은 트랜잭션이 아니며 수수료가 들지
              않습니다.
            </p>
            <button
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={() => {
                void handleSignIn();
              }}
            >
              서명하여 로그인
            </button>
          </>
        )}
      </PageBody>
    </Page>
  );
}
