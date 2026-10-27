import { isHex, verifyMessage } from "viem";
import { parseSiweMessage } from "viem/siwe";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getConnectors } from "wagmi/actions";
import { ApiError } from "../../lib/api-client.ts";
import type { LoginRequest } from "../../lib/api-schema.ts";
import {
  createFakeWallet,
  createFakeWalletConfig,
  hardhatAccount,
} from "../../testing/fake-wallet.ts";
import { connectWallet } from "../../wallet/connect.ts";
import { signIn } from "./sign-in.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const location = { host: "localhost:5173", origin: "http://localhost:5173" };
const renter = hardhatAccount(3);

function createAuthApi() {
  let issued = 0;
  const logins: LoginRequest[] = [];
  return {
    logins,
    nonceCount: () => issued,
    nonce: vi.fn(async () => {
      issued += 1;
      return {
        nonce: `nonce${String(issued).padStart(8, "0")}`,
        expiresAt: "2026-10-13T00:05:00.000Z",
      };
    }),
    login: vi.fn(async (body: LoginRequest) => {
      logins.push(body);
      return { address: renter.address.toLowerCase(), registered: false };
    }),
  };
}

async function setup(options: { chainId?: number; connect?: boolean } = {}) {
  const wallet = createFakeWallet({ accounts: [renter], chainId: options.chainId ?? 31337 });
  const config = createFakeWalletConfig(wallet);
  if (options.connect !== false) {
    const connector = getConnectors(config)[0];
    if (!connector) throw new Error("커넥터가 없다");
    await connectWallet(config, connector);
  }
  return { wallet, config, api: createAuthApi() };
}

describe("서명 로그인", () => {
  test("nonce를 받아 SIWE 메시지를 personal_sign으로 서명하고 원문 그대로 보낸다", async () => {
    const { wallet, config, api } = await setup();

    const result = await signIn({ config, api, location });

    expect(result).toEqual({
      kind: "ok",
      login: { address: renter.address.toLowerCase(), registered: false },
    });
    // 지갑에는 personal_sign 한 번만 간다(EIP-712 서명이나 트랜잭션이 아니다).
    expect(wallet.callsOf("personal_sign")).toHaveLength(1);
    expect(wallet.methods()).not.toContain("eth_signTypedData_v4");

    const sent = api.logins[0];
    if (!sent) throw new Error("로그인 요청이 없다");
    expect(wallet.signedMessages()).toEqual([sent.message]);
    expect(parseSiweMessage(sent.message)).toMatchObject({
      domain: "localhost:5173",
      address: renter.address,
      uri: "http://localhost:5173",
      version: "1",
      chainId: 31337,
      nonce: "nonce00000001",
    });
    expect(parseSiweMessage(sent.message).issuedAt).toBeInstanceOf(Date);
    expect(sent.signature).toMatch(/^0x[0-9a-fA-F]{130}$/);
    if (!isHex(sent.signature)) throw new Error("서명이 16진수가 아니다");
    await expect(
      verifyMessage({ address: renter.address, message: sent.message, signature: sent.signature }),
    ).resolves.toBe(true);
  });

  test("서명을 거부하면(4001) rejected이고 로그인 요청을 보내지 않는다", async () => {
    const { wallet, config, api } = await setup();
    wallet.rejectNext("personal_sign");

    await expect(signIn({ config, api, location })).resolves.toEqual({ kind: "rejected" });

    expect(api.login).not.toHaveBeenCalled();
  });

  test("거부·실패 뒤 다시 시도하면 nonce부터 새로 받는다", async () => {
    const { wallet, config, api } = await setup();
    wallet.rejectNext("personal_sign");
    await signIn({ config, api, location });
    api.login.mockRejectedValueOnce(
      new ApiError({
        type: "urn:erbdi:problem:nonce-invalid",
        title: "nonce",
        status: 401,
        instance: "/api/auth/login",
        code: "nonce-invalid",
      }),
    );

    const failed = await signIn({ config, api, location });
    const succeeded = await signIn({ config, api, location });

    expect(failed.kind).toBe("failed");
    expect(succeeded.kind).toBe("ok");
    expect(api.nonceCount()).toBe(3);
    // 지갑이 받은 서명 요청(거부한 것 포함)마다 nonce가 다르다.
    expect(wallet.signedMessages().map((message) => parseSiweMessage(message).nonce)).toEqual([
      "nonce00000001",
      "nonce00000002",
      "nonce00000003",
    ]);
  });

  test("체인이 31337이 아니면 서명을 요청하지 않는다", async () => {
    const { wallet, config, api } = await setup({ chainId: 1 });

    await expect(signIn({ config, api, location })).resolves.toEqual({
      kind: "blocked",
      reason: "wrong-chain",
    });

    expect(api.nonce).not.toHaveBeenCalled();
    expect(wallet.callsOf("personal_sign")).toEqual([]);
  });

  test("지갑이 연결돼 있지 않으면 서명을 요청하지 않는다", async () => {
    const { wallet, config, api } = await setup({ connect: false });

    await expect(signIn({ config, api, location })).resolves.toEqual({
      kind: "blocked",
      reason: "disconnected",
    });

    expect(api.nonce).not.toHaveBeenCalled();
    expect(wallet.callsOf("personal_sign")).toEqual([]);
  });

  test("nonce 발급이 실패하면 지갑에 서명을 요청하지 않는다", async () => {
    const { wallet, config, api } = await setup();
    api.nonce.mockRejectedValueOnce(new Error("API에 연결할 수 없다"));

    const result = await signIn({ config, api, location });

    expect(result.kind).toBe("failed");
    expect(wallet.callsOf("personal_sign")).toEqual([]);
  });
});
