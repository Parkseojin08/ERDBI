// 수집기 설정값 읽기를 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import { CollectorConfigError, loadCollectorConfig } from "./config.ts";

const BASE_ENV = {
  CONTRACT_ADDRESS: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  DATABASE_URL: "postgres://erbdi:change-me@127.0.0.1:5432/erbdi",
} as const;

describe("loadCollectorConfig", () => {
  test("기본값을 채운다", () => {
    const config = loadCollectorConfig({ ...BASE_ENV });
    expect(config).toEqual({
      rpcHttpUrl: "http://127.0.0.1:8545",
      rpcWsUrl: "ws://127.0.0.1:8545",
      chainId: 31337,
      contractAddress: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
      databaseUrl: BASE_ENV.DATABASE_URL,
      confirmations: 0,
      consistencyCheckIntervalMs: 60_000,
      reconnectIntervalMs: 1000,
      advisoryLockKey: 3_133_701,
      rpcRequestTimeoutMs: 5000,
    });
  });

  test("환경 값을 읽는다", () => {
    const config = loadCollectorConfig({
      ...BASE_ENV,
      CONFIRMATIONS: "2",
      CONSISTENCY_CHECK_INTERVAL: "30s",
      RECONNECT_INTERVAL: "2s",
      RPC_REQUEST_TIMEOUT: "10s",
    });
    expect(config.confirmations).toBe(2);
    expect(config.consistencyCheckIntervalMs).toBe(30_000);
    expect(config.reconnectIntervalMs).toBe(2000);
    expect(config.rpcRequestTimeoutMs).toBe(10_000);
  });

  test("필수값이 없으면 실패한다", () => {
    expect(() => loadCollectorConfig({})).toThrow(CollectorConfigError);
    expect(() => loadCollectorConfig({ CONTRACT_ADDRESS: BASE_ENV.CONTRACT_ADDRESS })).toThrow(
      /DATABASE_URL/,
    );
  });

  test("대문자 컨트랙트 주소는 거부한다", () => {
    expect(() =>
      loadCollectorConfig({
        ...BASE_ENV,
        CONTRACT_ADDRESS: "0x5FbdB2315678afecb367f032d93F642f64180aA3",
      }),
    ).toThrow(/CONTRACT_ADDRESS/);
  });

  test("기간 형식이 아니면 실패한다", () => {
    expect(() => loadCollectorConfig({ ...BASE_ENV, CONSISTENCY_CHECK_INTERVAL: "60" })).toThrow(
      CollectorConfigError,
    );
    expect(() => loadCollectorConfig({ ...BASE_ENV, RPC_REQUEST_TIMEOUT: "0s" })).toThrow(
      CollectorConfigError,
    );
    expect(() => loadCollectorConfig({ ...BASE_ENV, RECONNECT_INTERVAL: "1w" })).toThrow(
      "RECONNECT_INTERVAL: 기간 형식이 아니다(예: 60s, 15m, 1h, 7d)",
    );
  });
});
