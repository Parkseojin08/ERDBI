import { afterEach, describe, expect, test, vi } from "vitest";
import { getConnection, getConnectors } from "wagmi/actions";
import {
  createFakeWallet,
  createFakeWalletConfig,
  hardhatAccount,
} from "../testing/fake-wallet.ts";
import { walletConfig } from "./config.ts";
import { connectButtonLabel, connectWallet, selectableConnectors } from "./connect.ts";
import { isUserRejection } from "./errors.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function firstConnector(config: ReturnType<typeof createFakeWalletConfig>) {
  const connector = getConnectors(config)[0];
  if (!connector) throw new Error("커넥터가 없다");
  return connector;
}

function ids(list: { id: string }[], hasWindowEthereum: boolean): string[] {
  const wallet = createFakeWallet({ accounts: [], chainId: 31337 });
  const config = createFakeWalletConfig(wallet);
  const base = firstConnector(config);
  const connectors = list.map((item) => ({ ...base, ...item }));
  return selectableConnectors(connectors, hasWindowEthereum).map((connector) => connector.id);
}

describe("wagmi 설정", () => {
  test("체인은 hardhat(31337) 하나, 커넥터는 injected 하나다", () => {
    expect(walletConfig.chains.map((chain) => chain.id)).toEqual([31337]);
    expect(walletConfig.chains[0].rpcUrls.default.http).toEqual(["http://127.0.0.1:8545"]);
    expect(walletConfig.connectors.map((connector) => connector.type)).toEqual(["injected"]);
  });
});

describe("지갑 연결", () => {
  test("지갑에 계정을 요청해 연결한다", async () => {
    const wallet = createFakeWallet({ accounts: [hardhatAccount(3)], chainId: 31337 });
    const config = createFakeWalletConfig(wallet);

    await expect(connectWallet(config, firstConnector(config))).resolves.toEqual({ kind: "ok" });

    const connection = getConnection(config);
    expect(connection.status).toBe("connected");
    expect(connection.address).toBe(hardhatAccount(3).address);
    expect(connection.chainId).toBe(31337);
    expect(wallet.methods()).toContain("wallet_requestPermissions");
  });

  test("사용자가 연결을 거부하면(4001) rejected이고 연결되지 않는다", async () => {
    const wallet = createFakeWallet({ accounts: [hardhatAccount(3)], chainId: 31337 });
    wallet.rejectNext("wallet_requestPermissions");
    const config = createFakeWalletConfig(wallet);

    await expect(connectWallet(config, firstConnector(config))).resolves.toEqual({
      kind: "rejected",
    });
    expect(getConnection(config).status).toBe("disconnected");
  });

  test("계정 선택 요청을 지원하지 않는 지갑은 eth_requestAccounts로 연결한다", async () => {
    const wallet = createFakeWallet({ accounts: [hardhatAccount(3)], chainId: 31337 });
    wallet.failNext("wallet_requestPermissions", -32601);
    const config = createFakeWalletConfig(wallet);

    await expect(connectWallet(config, firstConnector(config))).resolves.toEqual({ kind: "ok" });
    expect(wallet.methods()).toContain("eth_requestAccounts");

    wallet.rejectNext("eth_requestAccounts");
    wallet.failNext("wallet_requestPermissions", -32601);
    const second = createFakeWalletConfig(wallet);
    await expect(connectWallet(second, firstConnector(second))).resolves.toEqual({
      kind: "rejected",
    });
  });

  test("지갑이 다른 체인을 보고 있어도 연결은 되고 체인 ID가 그대로 보인다", async () => {
    const wallet = createFakeWallet({ accounts: [hardhatAccount(3)], chainId: 1 });
    const config = createFakeWalletConfig(wallet);

    await connectWallet(config, firstConnector(config));

    expect(getConnection(config).chainId).toBe(1);
    expect(wallet.methods()).not.toContain("wallet_switchEthereumChain");
  });
});

describe("지갑 목록", () => {
  const generic = { id: "injected", type: "injected" };
  const metaMask = { id: "io.metamask", type: "injected" };
  const other = { id: "com.example", type: "injected" };

  test("EIP-6963으로 찾은 지갑이 있으면 그것만 보인다(여러 개면 모두)", () => {
    expect(ids([generic, metaMask], true)).toEqual(["io.metamask"]);
    expect(ids([generic, metaMask, other], true)).toEqual(["io.metamask", "com.example"]);
  });

  test("찾은 지갑이 없으면 window.ethereum이 있을 때만 기본 injected를 보인다", () => {
    expect(ids([generic], true)).toEqual(["injected"]);
    expect(ids([generic], false)).toEqual([]);
  });
});

describe("사용자 거부 판별", () => {
  test("code 4001을 cause 안쪽까지 찾는다", () => {
    const original = Object.assign(new Error("User rejected"), { code: 4001 });
    expect(isUserRejection(original)).toBe(true);
    expect(
      isUserRejection(new Error("wrapped", { cause: new Error("x", { cause: original }) })),
    ).toBe(true);
  });

  test("다른 오류는 거부가 아니다", () => {
    expect(isUserRejection(Object.assign(new Error("no chain"), { code: 4902 }))).toBe(false);
    expect(isUserRejection(new Error("x"))).toBe(false);
    expect(isUserRejection(undefined)).toBe(false);
    expect(isUserRejection("4001")).toBe(false);
  });
});

describe("지갑 연결 버튼 문구", () => {
  const metaMask = { id: "io.metamask", name: "MetaMask" };
  const generic = { id: "injected", name: "Injected" };

  test("EIP-6963으로 찾은 지갑에는 이름을 붙인다", () => {
    expect(connectButtonLabel(metaMask, "연결")).toBe("MetaMask 연결");
    expect(connectButtonLabel(metaMask, "다시 연결", true)).toBe("MetaMask 다시 연결");
  });

  test("이름을 붙이지 않으면 '지갑'으로 둔다", () => {
    expect(connectButtonLabel(metaMask, "다시 연결", false)).toBe("지갑 다시 연결");
  });

  test("기본 injected 커넥터는 항상 '지갑'으로 둔다", () => {
    expect(connectButtonLabel(generic, "연결")).toBe("지갑 연결");
    expect(connectButtonLabel(generic, "다시 연결", true)).toBe("지갑 다시 연결");
  });
});
