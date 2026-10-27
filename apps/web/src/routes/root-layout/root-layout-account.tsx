import { Link } from "@tanstack/react-router";
import { MenuIcon } from "@/components/menu/menu-icon.tsx";
import records from "@/components/ui/records.module.css";
import root from "./root-layout.module.css";

// 상단 바 오른쪽의 계정 표시(사람 아이콘 + 줄인 지갑 주소).
// 가입한 사용자에게는 내 정보(/profile)로 가는 링크이고, 가입 전에는 표시만 한다(2026-10-23 사용자 결정).

export const PROFILE_PATH = "/profile";

/** 지갑 주소를 앞 6자·뒤 4자로 줄인다(예: 0x7099…79c8). */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** 링크의 접근 가능한 이름. 화면 글자(줄인 주소)만으로는 목적지를 알 수 없어 "내 정보"를 앞에 둔다. */
export function accountLinkLabel(address: string): string {
  return `내 정보(지갑 주소 ${shortAddress(address)})`;
}

/** 지금 화면이 내 정보 화면인지. 끝의 /는 무시한다. */
export function isProfilePage(pathname: string): boolean {
  return pathname.replace(/\/+$/, "") === PROFILE_PATH;
}

export function AccountLink({
  address,
  registered,
  pathname,
}: {
  address: string;
  registered: boolean;
  pathname: string;
}) {
  const content = (
    <>
      <MenuIcon name="profile" className={root.accountIcon} />
      <span className={records.address} title={address}>
        {shortAddress(address)}
      </span>
    </>
  );
  if (!registered) return <span className={root.account}>{content}</span>;
  const current = isProfilePage(pathname);
  return (
    <Link
      to={PROFILE_PATH}
      className={`${root.account} ${root.accountLink}`}
      aria-label={accountLinkLabel(address)}
      aria-current={current ? "page" : undefined}
      data-current={current ? "page" : undefined}
      // 라우터의 활성 판정(aria-current)도 경로가 같을 때만 맞게 해 isProfilePage와 같게 둔다.
      activeOptions={{ exact: true, includeSearch: false }}
    >
      {content}
    </Link>
  );
}
