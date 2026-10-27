import { afterEach, describe, expect, test, vi } from "vitest";
import { getConnection, getConnectors } from "wagmi/actions";
import {
  createFakeWallet,
  createFakeWalletConfig,
  type FakeWalletOptions,
  hardhatAccount,
} from "../testing/fake-wallet.ts";
import { isRequiredChain, switchToRequiredChain } from "./chain.ts";
import { connectWallet } from "./connect.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function connected(options: Omit<FakeWalletOptions, "accounts">) {
  const wallet = createFakeWallet({ accounts: [hardhatAccount(3)], ...options });
  const config = createFakeWalletConfig(wallet);
  const connector = getConnectors(config)[0];
  if (!connector) throw new Error("커넥터가 없다");
  await connectWallet(config, connector);
  return { wallet, config };
}

describe("체인 전환·추가", () => {
  test("지갑에 로컬 체인이 있으면 전환만 요청한다", async () => {
    const { wallet, config } = await connected({ chainId: 1, knownChainIds: [1, 31337] });

    await expect(switchToRequiredChain(config)).resolves.toEqual({ kind: "ok" });

    expect(wallet.callsOf("wallet_switchEthereumChain")).toEqual([
      { method: "wallet_switchEthereumChain", params: [{ chainId: "0x7a69" }] },
    ]);
    expect(wallet.callsOf("wallet_addEthereumChain")).toEqual([]);
    expect(getConnection(config).chainId).toBe(31337);
  });

  test("전환이 4902(네트워크 없음)로 실패하면 체인을 추가하고 전환된다", async () => {
    const { wallet, config } = await connected({ chainId: 1, knownChainIds: [1] });

    await expect(switchToRequiredChain(config)).resolves.toEqual({ kind: "ok" });

    const order = wallet.methods().filter((method) => method.endsWith("EthereumChain"));
    expect(order).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain"]);
    // 추가 값은 지갑 설계 4절과 같다.
    expect(wallet.callsOf("wallet_addEthereumChain")[0]?.params).toEqual([
      {
        chainId: "0x7a69",
        chainName: "Hardhat",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["http://127.0.0.1:8545"],
      },
    ]);
    expect(getConnection(config).chainId).toBe(31337);
  });

  test("전환을 거부하면(4001) 체인을 추가하지 않고 상태도 그대로다", async () => {
    const { wallet, config } = await connected({ chainId: 1, knownChainIds: [1] });
    wallet.rejectNext("wallet_switchEthereumChain");

    await expect(switchToRequiredChain(config)).resolves.toEqual({ kind: "rejected" });

    expect(wallet.callsOf("wallet_addEthereumChain")).toEqual([]);
    expect(getConnection(config).chainId).toBe(1);
  });

  test("체인 추가를 거부하면 rejected이고 체인은 그대로다", async () => {
    const { wallet, config } = await connected({ chainId: 1, knownChainIds: [1] });
    wallet.rejectNext("wallet_addEthereumChain");

    await expect(switchToRequiredChain(config)).resolves.toEqual({ kind: "rejected" });
    expect(getConnection(config).chainId).toBe(1);
  });

  test("4902가 아닌 오류로 실패하면 체인을 추가하지 않는다", async () => {
    const { wallet, config } = await connected({ chainId: 1, knownChainIds: [1] });
    wallet.failNext("wallet_switchEthereumChain", -32603);

    const result = await switchToRequiredChain(config);

    expect(result.kind).toBe("failed");
    expect(wallet.callsOf("wallet_addEthereumChain")).toEqual([]);
    expect(getConnection(config).chainId).toBe(1);
  });
});

test("31337만 서명에 필요한 체인으로 본다", () => {
  expect(isRequiredChain(31337)).toBe(true);
  expect(isRequiredChain(1)).toBe(false);
  expect(isRequiredChain(undefined)).toBe(false);
});
