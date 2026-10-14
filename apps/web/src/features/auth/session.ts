// 앱의 로그인 상태(TanStack Query의 내 정보)를 다루는 연결 지점.
// API 클라이언트·wagmi 설정·Query 클라이언트를 로그인 흐름에 묶는다.

import { useEffect, useSyncExternalStore } from "react";
import { useConnection } from "wagmi";
import { api } from "../../lib/api-client.ts";
import { queryClient } from "../../lib/query-client.ts";
import { clearTxNotices } from "../../tx/notices.ts";
import { clearTxHashes } from "../../tx/storage.ts";
import { walletConfig } from "../../wallet/config.ts";
import { createAccountGuard } from "./account-guard.ts";
import { type LogOutResult, logOut } from "./logout.ts";
import { ME_QUERY_KEY, meQueryOptions, useMe } from "./me.ts";
import { ACCOUNT_SWITCHING_MESSAGE, accountSwitchMessage } from "./messages.ts";
import { type SignInResult, signIn } from "./sign-in.ts";

/** 웹이 가진 로그인 상태를 비운다. 보관 해시와 메모리 안내도 함께 지운다. 화면은 로그인 화면으로 돌아간다. */
export function clearSession(): void {
  queryClient.setQueryData(ME_QUERY_KEY, null);
  clearTxHashes();
  clearTxNotices();
}

/** 로그아웃한다. */
export function logOutSession(): Promise<LogOutResult> {
  return logOut({ api, clearSession });
}

/** 지금 지갑 계정으로 서명 로그인하고, 성공하면 내 정보를 다시 받는다. */
export async function signInSession(): Promise<SignInResult> {
  const result = await signIn({ config: walletConfig, api, location: window.location });
  if (result.kind === "ok") {
    await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }
  return result;
}

// 계정이 바뀌어 로그아웃·재로그인한 일을 화면에 알리는 안내 문구.
let sessionNotice: string | null = null;
const noticeListeners = new Set<() => void>();

export function setSessionNotice(notice: string | null): void {
  sessionNotice = notice;
  for (const listener of noticeListeners) listener();
}

function subscribeNotice(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
}

export function useSessionNotice(): string | null {
  return useSyncExternalStore(subscribeNotice, () => sessionNotice);
}

const accountGuard = createAccountGuard({
  config: walletConfig,
  getSessionAddress: () => queryClient.getQueryData(meQueryOptions.queryKey)?.address ?? null,
  logOut: logOutSession,
  signIn: signInSession,
  onLoggedOut: () => {
    setSessionNotice(ACCOUNT_SWITCHING_MESSAGE);
  },
  onSwitched: (outcome) => {
    // 계정 바뀜 경로에서는 로그아웃 요청 결과와 관계없이 보관 해시와 안내를 지운다(확정 9번).
    // 사용자가 누른 로그아웃이 실패한 경우는 로그아웃 함수에서 clearSession을 부르지 않아 유지된다.
    if (outcome.logout.kind === "failed") {
      clearTxHashes();
      clearTxNotices();
    }
    setSessionNotice(accountSwitchMessage(outcome));
  },
});

/**
 * 로그인한 주소와 지갑 계정이 달라졌는지 본다. 화면을 다시 열었을 때(내 정보가 늦게 도착)와
 * 지갑이 다시 연결됐을 때도 확인하도록 두 값이 바뀔 때마다 부른다.
 */
export function useAccountGuard(): void {
  const sessionAddress = useMe().data?.address;
  const walletAddress = useConnection().address;
  useEffect(() => {
    if (sessionAddress && walletAddress) void accountGuard.check();
  }, [sessionAddress, walletAddress]);
}
