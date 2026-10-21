import { Link, Outlet } from "@tanstack/react-router";
import { useState } from "react";
import { useConnection } from "wagmi";
import { useMe } from "../features/auth/me.ts";
import {
  logOutSession,
  setSessionNotice,
  useAccountGuard,
  useSessionNotice,
} from "../features/auth/session.ts";
import { signBlockMessages, signBlockReason } from "../wallet/sign-guard.ts";
import { type MenuItem, visibleMenu } from "./menu.ts";
import { PendingTransactions } from "./pending-transactions.tsx";

function MenuEntry({ item }: { item: MenuItem }) {
  if (item.to) return <Link to={item.to}>{item.label}</Link>;
  return <span className="nav-disabled">{item.label} (준비 중)</span>;
}

/** 모든 화면의 바깥 틀. 위쪽에 메뉴, 로그인한 지갑, 로그아웃을 둔다. */
export function RootLayout() {
  const me = useMe();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const menu = visibleMenu(me.data);
  const connection = useConnection();
  const sessionNotice = useSessionNotice();
  useAccountGuard();

  // 로그인한 상태에서 지갑이 끊겼거나 체인이 바뀌었으면 서명 요청을 막고 안내한다.
  // 지갑을 다시 연결하는 중(화면을 막 열었을 때)에는 안내하지 않는다.
  const settled = connection.status === "connected" || connection.status === "disconnected";
  const blocked = me.data && settled ? signBlockReason(connection) : null;

  async function handleLogout() {
    setBusy(true);
    setMessage(null);
    setSessionNotice(null);
    try {
      const result = await logOutSession();
      if (result.kind === "failed") setMessage(result.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">
          <Link to="/">ERBDI 장비 대여권</Link>
        </span>
        <nav className="app-nav" aria-label="메뉴">
          {menu.common.map((item) => (
            <MenuEntry key={item.label} item={item} />
          ))}
          {menu.admin.length > 0 && (
            <span className="nav-group">
              <span className="nav-group-label">관리자 메뉴</span>
              {menu.admin.map((item) => (
                <MenuEntry key={item.label} item={item} />
              ))}
            </span>
          )}
        </nav>
        {me.data && (
          <div className="app-user">
            <span className="address" title={me.data.address}>
              {me.data.address.slice(0, 6)}…{me.data.address.slice(-4)}
            </span>
            {me.data.registered && (
              <span className="badge">{me.data.isAdmin ? "관리자" : "대여자"}</span>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                void handleLogout();
              }}
            >
              로그아웃
            </button>
          </div>
        )}
      </header>
      {message && (
        <p className="banner" role="alert">
          {message}
        </p>
      )}
      {sessionNotice && (
        <p className="banner" role="status">
          {sessionNotice}
        </p>
      )}
      {blocked && (
        <p className="banner" role="status">
          {signBlockMessages[blocked]}
        </p>
      )}
      <PendingTransactions />
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
