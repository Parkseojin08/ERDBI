import { afterEach, describe, expect, test, vi } from "vitest";
import { getConnection, getConnectors } from "wagmi/actions";
import type { LoginRequest } from "../../lib/api-schema.ts";
import {
  createFakeWallet,
  createFakeWalletConfig,
  hardhatAccount,
} from "../../testing/fake-wallet.ts";
import { connectWallet } from "../../wallet/connect.ts";
import { type AccountSwitchOutcome, createAccountGuard } from "./account-guard.ts";
import { logOut } from "./logout.ts";
import { signIn } from "./sign-in.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const admin = hardhatAccount(1);
const renter = hardhatAccount(3);
const location = { host: "localhost:5173", origin: "http://localhost:5173" };

/**
 * 지갑(가짜 공급자) + wagmi + 로그인 상태를 흉내 낸 API로 계정 감시를 세운다.
 * session은 서버 쿠키에 묶인 로그인 주소 역할을 한다.
 */
async function setup(options: { loggedInAs?: string | null } = {}) {
  const wallet = createFakeWallet({ accounts: [admin], chainId: 31337 });
  const config = createFakeWalletConfig(wallet);
  const connector = getConnectors(config)[0];
  if (!connector) throw new Error("커넥터가 없다");
  await connectWallet(config, connector);

  const state = {
    session: options.loggedInAs === undefined ? admin.address.toLowerCase() : options.loggedInAs,
    events: [] as string[],
    outcomes: [] as AccountSwitchOutcome[],
  };
  const api = {
    nonce: async () => ({ nonce: "nonce00000001", expiresAt: "2026-10-13T00:05:00.000Z" }),
    login: async (_body: LoginRequest) => {
      const address = getConnection(config).address?.toLowerCase() ?? "";
      state.events.push(`login ${address}`);
      state.session = address;
      return { address, registered: true };
    },
    logout: vi.fn(async () => {
      state.events.push("logout");
    }),
  };
  const guard = createAccountGuard({
    config,
    getSessionAddress: () => state.session,
    logOut: () =>
      logOut({
        api,
        clearSession: () => {
          state.session = null;
        },
      }),
    signIn: () => signIn({ config, api, location }),
    onLoggedOut: (address) => {
      state.events.push(`logged-out ${address}`);
    },
    onSwitched: (outcome) => {
      state.outcomes.push(outcome);
    },
  });
  return { wallet, config, api, state, guard };
}

/** 지갑 이벤트가 불러온 처리가 끝날 때까지 기다린다. */
async function settled(guard: { check(): Promise<void> }) {
  await vi.waitFor(() => guard.check());
  await guard.check();
}

describe("계정 바뀜", () => {
  test("지갑 계정이 바뀌면(accountsChanged) 로그아웃하고 새 계정으로 다시 로그인한다", async () => {
    const { wallet, state, guard } = await setup();

    wallet.changeAccounts([renter]);
    await vi.waitFor(() => expect(state.outcomes).toHaveLength(1));

    const renterAddress = renter.address.toLowerCase();
    expect(state.events).toEqual([
      "logout",
      `logged-out ${renterAddress}`,
      `login ${renterAddress}`,
    ]);
    expect(state.session).toBe(renterAddress);
    expect(state.outcomes[0]).toMatchObject({
      address: renterAddress,
      logout: { kind: "ok" },
      signIn: { kind: "ok" },
    });
    // 새 계정의 서명 요청이 지갑에 갔다.
    expect(wallet.callsOf("personal_sign")[0]?.params).toEqual([
      expect.any(String),
      renter.address,
    ]);
    guard.stop();
  });

  test("다시 로그인하는 서명을 거부하면(4001) 로그아웃 상태로 남는다", async () => {
    const { wallet, state, guard } = await setup();
    wallet.rejectNext("personal_sign");

    wallet.changeAccounts([renter]);
    await vi.waitFor(() => expect(state.outcomes).toHaveLength(1));

    expect(state.events).toEqual(["logout", `logged-out ${renter.address.toLowerCase()}`]);
    expect(state.session).toBeNull();
    expect(state.outcomes[0]?.signIn).toEqual({ kind: "rejected" });
    guard.stop();
  });

  test("로그아웃 요청이 실패하면 다시 로그인을 시도하지 않고 알린다", async () => {
    const { wallet, api, state, guard } = await setup();
    api.logout.mockRejectedValueOnce(new Error("API에 연결할 수 없다"));

    wallet.changeAccounts([renter]);
    await vi.waitFor(() => expect(state.outcomes).toHaveLength(1));

    expect(state.outcomes[0]).toMatchObject({ logout: { kind: "failed" }, signIn: null });
    expect(wallet.callsOf("personal_sign")).toEqual([]);
    guard.stop();
  });

  test("로그인한 주소와 지갑 계정이 같으면 아무것도 하지 않는다", async () => {
    const { wallet, api, state, guard } = await setup();

    wallet.changeAccounts([admin]);
    await settled(guard);

    expect(api.logout).not.toHaveBeenCalled();
    expect(state.outcomes).toEqual([]);
    guard.stop();
  });

  test("로그인 전에는 계정이 바뀌어도 아무것도 하지 않는다", async () => {
    const { wallet, api, state, guard } = await setup({ loggedInAs: null });

    wallet.changeAccounts([renter]);
    await settled(guard);

    expect(api.logout).not.toHaveBeenCalled();
    expect(wallet.callsOf("personal_sign")).toEqual([]);
    expect(state.outcomes).toEqual([]);
    guard.stop();
  });

  test("화면을 다시 열었을 때 지갑 계정이 로그인한 주소와 다르면 check가 같은 처리를 한다", async () => {
    // 쿠키는 3번 계정으로 로그인돼 있는데 지갑은 1번 계정으로 연결된 경우.
    const { state, guard } = await setup({ loggedInAs: renter.address.toLowerCase() });

    await guard.check();

    const adminAddress = admin.address.toLowerCase();
    expect(state.events).toEqual(["logout", `logged-out ${adminAddress}`, `login ${adminAddress}`]);
    expect(state.session).toBe(adminAddress);
    guard.stop();
  });

  test("처리 중에 check를 여러 번 불러도 로그아웃은 1번이다", async () => {
    const { api, guard } = await setup({ loggedInAs: renter.address.toLowerCase() });

    await Promise.all([guard.check(), guard.check(), guard.check()]);

    expect(api.logout).toHaveBeenCalledTimes(1);
    guard.stop();
  });

  test("stop 뒤에는 지갑 이벤트에 반응하지 않는다", async () => {
    const { wallet, api, guard } = await setup();
    guard.stop();

    wallet.changeAccounts([renter]);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(api.logout).not.toHaveBeenCalled();
  });
});

describe("체인 바뀜·끊김", () => {
  test("체인이 31337이 아니게 바뀌면(chainChanged) 서명을 요청하지 않는다", async () => {
    const { wallet, config, api } = await setup();

    wallet.changeChain(1);
    await vi.waitFor(() => expect(getConnection(config).chainId).toBe(1));

    await expect(signIn({ config, api, location })).resolves.toEqual({
      kind: "blocked",
      reason: "wrong-chain",
    });
    expect(wallet.callsOf("personal_sign")).toEqual([]);

    // 31337로 돌아오면 다시 서명할 수 있다.
    wallet.changeChain(31337);
    await vi.waitFor(() => expect(getConnection(config).chainId).toBe(31337));
    await expect(signIn({ config, api, location })).resolves.toMatchObject({ kind: "ok" });
  });

  test("지갑 연결이 끊기면(disconnect) 서명을 요청하지 않고 로그아웃도 하지 않는다", async () => {
    const { wallet, config, api, state, guard } = await setup();

    wallet.disconnect();
    await vi.waitFor(() => expect(getConnection(config).status).toBe("disconnected"));
    await settled(guard);

    await expect(signIn({ config, api, location })).resolves.toEqual({
      kind: "blocked",
      reason: "disconnected",
    });
    expect(wallet.callsOf("personal_sign")).toEqual([]);
    expect(api.logout).not.toHaveBeenCalled();
    expect(state.session).toBe(admin.address.toLowerCase());
    guard.stop();
  });
});
