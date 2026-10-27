import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection } from "wagmi";
import { type DrawerEvent, nextDrawer, WIDE_MEDIA_QUERY } from "@/components/drawer.ts";
import { hasMenu, type MenuItem, menuItemCurrent, visibleMenu } from "@/components/menu/menu.ts";
import { MenuIcon } from "@/components/menu/menu-icon.tsx";
import { PendingTransactions } from "@/components/pending-transactions.tsx";
import { ThemeToggle } from "@/components/theme-toggle/theme-toggle.tsx";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import { useMe } from "@/features/auth/me.ts";
import {
  logOutSession,
  setSessionNotice,
  useAccountGuard,
  useSessionNotice,
} from "@/features/auth/session.ts";
import { signBlockMessages, signBlockReason } from "@/wallet/sign-guard.ts";
import root from "./root-layout.module.css";
import { AccountLink } from "./root-layout-account.tsx";

const SERVICE_NAME = "ERBDI 장비 대여권";
const SIDEBAR_ID = "app-sidebar";
const MAIN_ID = "main-content";
const ADMIN_GROUP_LABEL_ID = "app-sidebar-admin";

function MenuEntry({
  item,
  pathname,
  onSelect,
}: {
  item: MenuItem;
  pathname: string;
  onSelect: () => void;
}) {
  const label = (
    <>
      <MenuIcon name={item.icon} className={root.navIcon} />
      <span>{item.label}</span>
    </>
  );
  if (!item.to) {
    return (
      <span className={`${root.navItem} ${root.navDisabled}`}>
        {label}
        <span className={root.navNote}>(준비 중)</span>
      </span>
    );
  }
  const current = menuItemCurrent(pathname, item.to);
  return (
    <Link
      to={item.to}
      className={root.navItem}
      // 라우터의 활성 판정은 경로가 같을 때만(검색 조건 무관) 맞게 해 menuItemCurrent의 "page"와 같게 둔다.
      activeOptions={{ exact: true, includeSearch: false }}
      aria-current={current === "page" ? "page" : current === "section" ? "true" : undefined}
      data-current={current ?? undefined}
      onClick={onSelect}
    >
      {label}
    </Link>
  );
}

/**
 * 모든 화면의 바깥 틀. 왼쪽 사이드바에 서비스 이름과 메뉴를, 본문 위쪽 바에 테마 전환·로그인한 지갑·로그아웃을 둔다.
 * 로그인한 지갑 주소는 가입한 사용자에게 내 정보로 가는 링크다(root-layout-account.tsx). 좁은 화면에서도 상단 바에 늘 보인다.
 * 768px 미만에서는 사이드바를 숨기고 상단 바의 메뉴 버튼으로 서랍처럼 연다(drawer.ts).
 */
export function RootLayout() {
  const me = useMe();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerOpenRef = useRef(false);
  const pendingFocusRef = useRef<"menu" | "button" | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const menu = visibleMenu(me.data);
  const showMenuButton = hasMenu(menu);
  const connection = useConnection();
  const sessionNotice = useSessionNotice();
  useAccountGuard();

  // 로그인한 상태에서 지갑이 끊겼거나 체인이 바뀌었으면 서명 요청을 막고 안내한다.
  // 지갑을 다시 연결하는 중(화면을 막 열었을 때)에는 안내하지 않는다.
  const settled = connection.status === "connected" || connection.status === "disconnected";
  const blocked = me.data && settled ? signBlockReason(connection) : null;

  const drawerEvent = useCallback((event: DrawerEvent) => {
    const change = nextDrawer(drawerOpenRef.current, event);
    drawerOpenRef.current = change.open;
    pendingFocusRef.current = change.focusMenu ? "menu" : change.focusButton ? "button" : null;
    setDrawerOpen(change.open);
  }, []);

  // 서랍이 그려진 뒤(또는 숨겨진 뒤) 포커스를 옮긴다. 열면 메뉴 안 첫 링크, Esc·바깥·메뉴 선택으로 닫으면 메뉴 버튼.
  useEffect(() => {
    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (target === "menu" && drawerOpen) {
      sidebarRef.current?.querySelector<HTMLElement>("a[href]")?.focus();
    } else if (target === "button" && !drawerOpen) {
      menuButtonRef.current?.focus();
    }
  }, [drawerOpen]);

  // 서랍이 열려 있을 때만 Esc와 포커스 이동을 듣는다.
  // 포커스가 서랍과 메뉴 버튼 밖(덮개 뒤 본문)으로 나가면 서랍을 닫는다.
  useEffect(() => {
    if (!drawerOpen) return undefined;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") drawerEvent("escape");
    }
    function onFocusIn(event: FocusEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (sidebarRef.current?.contains(target) || menuButtonRef.current?.contains(target)) return;
      drawerEvent("focus-left");
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [drawerOpen, drawerEvent]);

  // 화면이 넓어지면 사이드바가 늘 보이므로 서랍 상태를 닫힘으로 되돌린다.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(WIDE_MEDIA_QUERY);
    function onChange() {
      if (query.matches) drawerEvent("wide");
    }
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [drawerEvent]);

  // 메뉴가 사라지면(로그아웃 등) 메뉴 버튼도 없어지므로 서랍을 닫는다.
  useEffect(() => {
    if (!showMenuButton) drawerEvent("wide");
  }, [showMenuButton, drawerEvent]);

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

  const selectMenu = () => drawerEvent("select");

  return (
    <div className={root.app}>
      <a
        className={root.skipLink}
        href={`#${MAIN_ID}`}
        onClick={(event) => {
          // 주소의 # 조각을 바꾸지 않고 본문으로 포커스만 옮긴다.
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        본문으로 바로 가기
      </a>

      <nav
        id={SIDEBAR_ID}
        ref={sidebarRef}
        className={root.sidebar}
        aria-label="주 메뉴"
        data-open={drawerOpen ? "true" : undefined}
      >
        <div className={root.drawerHead}>
          <Link to="/" className={root.brand} onClick={selectMenu}>
            {SERVICE_NAME}
          </Link>
          {/* 열린 서랍은 상단 바의 메뉴 버튼을 덮으므로 서랍 안에 닫기 버튼을 둔다(좁은 화면에서만 보인다). */}
          {drawerOpen && (
            <button
              type="button"
              className={root.drawerClose}
              aria-label="메뉴 닫기"
              aria-controls={SIDEBAR_ID}
              onClick={() => drawerEvent("close")}
            >
              <MenuIcon name="close" className={root.navIcon} />
            </button>
          )}
        </div>
        {menu.common.length > 0 && (
          <ul className={root.navList}>
            {menu.common.map((item) => (
              <li key={item.label}>
                <MenuEntry item={item} pathname={pathname} onSelect={selectMenu} />
              </li>
            ))}
          </ul>
        )}
        {menu.admin.length > 0 && (
          <div className={root.navGroup}>
            <p className={root.navGroupLabel} id={ADMIN_GROUP_LABEL_ID}>
              관리자 메뉴
            </p>
            <ul className={root.navList} aria-labelledby={ADMIN_GROUP_LABEL_ID}>
              {menu.admin.map((item) => (
                <li key={item.label}>
                  <MenuEntry item={item} pathname={pathname} onSelect={selectMenu} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {!showMenuButton && <p className={root.navEmpty}>로그인하고 가입하면 메뉴가 보입니다.</p>}
      </nav>

      {drawerOpen && (
        // 덮개는 마우스·터치로 바깥을 누를 때 닫는 자리다. 키보드는 Esc와 메뉴 버튼으로 닫는다.
        <div className={root.scrim} aria-hidden="true" onClick={() => drawerEvent("outside")} />
      )}

      <div className={root.body}>
        <header className={root.topbar}>
          {showMenuButton && (
            <button
              ref={menuButtonRef}
              type="button"
              className={root.menuButton}
              aria-expanded={drawerOpen}
              aria-controls={SIDEBAR_ID}
              onClick={() => drawerEvent("toggle")}
            >
              <MenuIcon name={drawerOpen ? "close" : "menu"} className={root.navIcon} />
              {/* 아주 좁은 화면에서는 글자를 숨기고 아이콘만 보인다(이름은 보조 기술에 남는다). */}
              <span className={root.compactLabel}>메뉴</span>
            </button>
          )}
          <Link to="/" className={root.topbarBrand}>
            {SERVICE_NAME}
          </Link>
          <div className={root.topbarActions}>
            <ThemeToggle />
            {me.data && (
              <div className={root.user}>
                <AccountLink
                  address={me.data.address}
                  registered={me.data.registered}
                  pathname={pathname}
                />
                {me.data.registered && (
                  <span className={root.badge}>{me.data.isAdmin ? "관리자" : "대여자"}</span>
                )}
                <button
                  type="button"
                  className={`${controls.secondary} ${root.logout}`}
                  disabled={busy}
                  aria-busy={busy}
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  <MenuIcon name="logout" className={root.logoutIcon} />
                  <span className={root.compactLabel}>로그아웃</span>
                </button>
              </div>
            )}
          </div>
        </header>
        {(message || sessionNotice || blocked) && (
          <div className={root.notices}>
            {message && (
              <p className={feedback.banner} role="alert">
                {message}
              </p>
            )}
            {sessionNotice && (
              <p className={feedback.banner} role="status">
                {sessionNotice}
              </p>
            )}
            {blocked && (
              <p className={feedback.banner} role="status">
                {signBlockMessages[blocked]}
              </p>
            )}
          </div>
        )}
        <div className={root.pending}>
          <PendingTransactions />
        </div>
        <main id={MAIN_ID} ref={mainRef} className={root.main} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
