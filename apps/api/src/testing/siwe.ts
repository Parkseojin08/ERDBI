// 시험용 로그인 메시지 작성·서명. 웹이 하는 일(viem/siwe createSiweMessage + personal_sign)을
// 그대로 한다. 메시지 서명은 트랜잭션이 아니다.
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";
import type { Hex, LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type CreateSiweMessageParameters, createSiweMessage } from "viem/siwe";

export interface TestWallet {
  readonly account: LocalAccount;
  readonly address: LowercaseAddress;
}

/** 무작위 키의 시험용 지갑 */
export function createTestWallet(): TestWallet {
  const account = privateKeyToAccount(generatePrivateKey());
  return { account, address: normalizeAddress(account.address) };
}

export interface SiweContext {
  /** 웹 주소(WEB_ORIGIN) */
  readonly webOrigin: string;
  readonly chainId: number;
  readonly nonce: string;
}

export interface SignedLogin {
  readonly message: string;
  readonly signature: Hex;
}

/** 로그인 메시지를 만든다. overrides로 항목을 바꿔 실패 경우를 만든다. */
export function buildSiweMessage(
  wallet: TestWallet,
  context: SiweContext,
  overrides: Partial<CreateSiweMessageParameters> = {},
): string {
  return createSiweMessage({
    address: wallet.account.address,
    chainId: context.chainId,
    domain: new URL(context.webOrigin).host,
    nonce: context.nonce,
    uri: context.webOrigin,
    version: "1",
    ...overrides,
  });
}

/** 로그인 메시지를 만들어 지갑 키로 서명한다(POST /api/auth/login 본문). */
export async function signLogin(
  wallet: TestWallet,
  context: SiweContext,
  overrides: Partial<CreateSiweMessageParameters> = {},
): Promise<SignedLogin> {
  const message = buildSiweMessage(wallet, context, overrides);
  return { message, signature: await wallet.account.signMessage({ message }) };
}
