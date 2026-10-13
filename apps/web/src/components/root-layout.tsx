import { Outlet } from "@tanstack/react-router";
import { useState } from "react";
import { useMe } from "../features/auth/me.ts";
import { logOutSession } from "../features/auth/session.ts";

/** 모든 화면의 바깥 틀. 위쪽에 로그인한 지갑과 로그아웃을 둔다. */
export function RootLayout() {
  const me = useMe();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleLogout() {
    setBusy(true);
    setMessage(null);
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
        <span className="app-title">ERBDI 장비 대여권</span>
        <nav className="app-nav" aria-label="메뉴" />
        {me.data && (
          <div className="app-user">
            <span className="address" title={me.data.address}>
              {me.data.address.slice(0, 6)}…{me.data.address.slice(-4)}
            </span>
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
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
