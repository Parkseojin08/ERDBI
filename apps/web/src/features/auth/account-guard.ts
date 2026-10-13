// 지갑 계정이 바뀌었을 때의 처리(지갑 설계 4절).
// 토큰은 지갑 주소에 묶여 있다. 지갑 계정이 로그인한 주소와 달라지면 다른 사람 명의로 서명을
// 요청하게 되므로, 로그아웃(refresh 무효, 쿠키 삭제)하고 바로 새 계정으로 다시 로그인한다.

import { normalizeAddress } from "@erbdi/shared";
import type { Config } from "wagmi";
import { getConnection, watchConnection } from "wagmi/actions";
import type { LogOutResult } from "./logout.ts";
import type { SignInResult } from "./sign-in.ts";

export interface AccountSwitchOutcome {
  /** 바뀐 지갑 계정(소문자). */
  address: string;
  logout: LogOutResult;
  /** 다시 로그인한 결과. 로그아웃이 실패해 시도하지 않았으면 null이다. */
  signIn: SignInResult | null;
}

export interface AccountGuardDeps {
  config: Config;
  /** 지금 로그인한 지갑 주소(소문자). 로그인 전이면 null이다. */
  getSessionAddress: () => string | null;
  logOut: () => Promise<LogOutResult>;
  /** 지금 지갑 계정으로 로그인한다. 성공하면 getSessionAddress가 새 주소를 돌려줘야 한다. */
  signIn: () => Promise<SignInResult>;
  /** 로그아웃한 직후, 다시 로그인하기 전에 불린다. */
  onLoggedOut?: (address: string) => void;
  onSwitched: (outcome: AccountSwitchOutcome) => void;
}

export interface AccountGuard {
  /** 로그인한 주소와 지갑 계정을 비교해, 다르면 로그아웃 후 다시 로그인한다. */
  check(): Promise<void>;
  /** 지갑 이벤트 구독을 끝낸다. */
  stop(): void;
}

export function createAccountGuard(deps: AccountGuardDeps): AccountGuard {
  let running: Promise<void> | null = null;

  function mismatch(): string | null {
    const session = deps.getSessionAddress();
    const wallet = getConnection(deps.config).address;
    if (!session || !wallet) return null;
    const walletAddress = normalizeAddress(wallet);
    return walletAddress === session ? null : walletAddress;
  }

  async function reconcile(): Promise<void> {
    // 서명을 기다리는 동안 계정이 또 바뀔 수 있으므로 같아질 때까지 본다.
    for (let address = mismatch(); address !== null; address = mismatch()) {
      const logout = await deps.logOut();
      if (logout.kind === "failed") {
        deps.onSwitched({ address, logout, signIn: null });
        return;
      }
      deps.onLoggedOut?.(address);
      const signIn = await deps.signIn();
      deps.onSwitched({ address, logout, signIn });
      if (signIn.kind !== "ok") return;
    }
  }

  function check(): Promise<void> {
    running ??= reconcile().finally(() => {
      running = null;
    });
    return running;
  }

  // accountsChanged는 wagmi injected 커넥터가 받아 연결 상태의 주소를 바꾼다.
  const stop = watchConnection(deps.config, {
    onChange(connection, previous) {
      if (connection.address !== previous.address) void check();
    },
  });

  return { check, stop };
}
