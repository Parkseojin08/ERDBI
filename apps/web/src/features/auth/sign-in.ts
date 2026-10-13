// 서명 로그인(지갑 설계 5.2, 명세의 '로그인 메시지').
// nonce 발급 → SIWE 메시지 작성 → 지갑 서명(personal_sign) → 메시지 원문과 서명 전송.
// nonce는 1회용이라 시도할 때마다 새로 받는다.

import { createSiweMessage } from "viem/siwe";
import type { Config } from "wagmi";
import { getConnection, signMessage } from "wagmi/actions";
import type { ApiClient } from "../../lib/api-client.ts";
import type { LoginResponse } from "../../lib/api-schema.ts";
import { REQUIRED_CHAIN_ID } from "../../wallet/config.ts";
import { isUserRejection } from "../../wallet/errors.ts";
import { type SignBlockReason, signBlockReason } from "../../wallet/sign-guard.ts";

export type SignInResult =
  | { kind: "ok"; login: LoginResponse }
  /** 사용자가 지갑에서 서명을 거부했다(4001). 안내만 하고 상태는 그대로 둔다. */
  | { kind: "rejected" }
  /** 지갑이 끊겼거나 체인이 달라 서명을 요청하지 않았다. */
  | { kind: "blocked"; reason: SignBlockReason }
  | { kind: "failed"; error: unknown };

export interface SignInDeps {
  config: Config;
  api: Pick<ApiClient, "nonce" | "login">;
  /** 웹 주소. 메시지의 도메인(host)과 URI(origin)가 된다. API가 WEB_ORIGIN과 비교한다. */
  location: { host: string; origin: string };
}

export async function signIn({ config, api, location }: SignInDeps): Promise<SignInResult> {
  const connection = getConnection(config);
  const blocked = signBlockReason(connection);
  if (blocked || !connection.address) {
    return { kind: "blocked", reason: blocked ?? "disconnected" };
  }

  try {
    const { nonce } = await api.nonce();
    const message = createSiweMessage({
      address: connection.address,
      chainId: REQUIRED_CHAIN_ID,
      domain: location.host,
      uri: location.origin,
      version: "1",
      nonce,
    });
    const signature = await signMessage(config, { account: connection.address, message });
    // 서명한 문자열을 그대로 보낸다. 한 글자라도 다르면 서명이 맞지 않는다.
    const login = await api.login({ message, signature });
    return { kind: "ok", login };
  } catch (error) {
    if (isUserRejection(error)) return { kind: "rejected" };
    return { kind: "failed", error };
  }
}
