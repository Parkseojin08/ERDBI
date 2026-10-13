import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig, parseDuration } from "./config.ts";

const REQUIRED = {
  CONTRACT_ADDRESS: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  DATABASE_URL: "postgres://user:pw@127.0.0.1:5432/erbdi",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
};

describe("loadConfig", () => {
  test("비밀값 외에는 구현 계획 4.1의 기본값을 쓴다", () => {
    expect(loadConfig({ ...REQUIRED, NONCE_TTL: "" })).toEqual({
      rpcHttpUrl: "http://127.0.0.1:8545",
      chainId: 31337,
      contractAddress: REQUIRED.CONTRACT_ADDRESS,
      databaseUrl: REQUIRED.DATABASE_URL,
      apiPort: 3000,
      webOrigin: "http://localhost:5173",
      jwtAccessSecret: REQUIRED.JWT_ACCESS_SECRET,
      jwtRefreshSecret: REQUIRED.JWT_REFRESH_SECRET,
      accessTokenTtlMs: 15 * 60_000,
      refreshTokenTtlMs: 7 * 86_400_000,
      nonceTtlMs: 5 * 60_000,
    });
  });

  test("지정한 값을 읽는다", () => {
    const config = loadConfig({
      ...REQUIRED,
      API_PORT: "3100",
      WEB_ORIGIN: "http://127.0.0.1:5173",
      ACCESS_TOKEN_TTL: "30s",
      NONCE_TTL: "2m",
    });
    expect(config.apiPort).toBe(3100);
    expect(config.webOrigin).toBe("http://127.0.0.1:5173");
    expect(config.accessTokenTtlMs).toBe(30_000);
    expect(config.nonceTtlMs).toBe(120_000);
  });

  test.each([
    ["JWT 비밀값 없음", { JWT_ACCESS_SECRET: undefined }],
    ["JWT 비밀값이 짧음", { JWT_REFRESH_SECRET: "short" }],
    ["두 JWT 비밀값이 같음", { JWT_REFRESH_SECRET: REQUIRED.JWT_ACCESS_SECRET }],
    ["DATABASE_URL 없음", { DATABASE_URL: "" }],
    ["컨트랙트 주소 없음", { CONTRACT_ADDRESS: "" }],
    ["컨트랙트 주소에 대문자", { CONTRACT_ADDRESS: "0x5FbDB2315678afecb367f032d93F642f64180aa3" }],
    ["포트가 숫자가 아님", { API_PORT: "abc" }],
    ["포트 범위 밖", { API_PORT: "70000" }],
    ["체인 ID가 0", { CHAIN_ID: "0" }],
    ["웹 주소에 경로가 있음", { WEB_ORIGIN: "http://localhost:5173/" }],
    ["웹 주소가 URL이 아님", { WEB_ORIGIN: "localhost" }],
    ["기간 형식 오류", { ACCESS_TOKEN_TTL: "15" }],
  ])("%s: ConfigError", (_name, override) => {
    expect(() => loadConfig({ ...REQUIRED, ...override })).toThrow(ConfigError);
  });

  test("오류 메시지에 비밀값을 넣지 않는다", () => {
    const secret = "short-secret-value";
    expect(() => loadConfig({ ...REQUIRED, JWT_ACCESS_SECRET: secret })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining(secret) }),
    );
  });
});

describe("parseDuration", () => {
  test.each([
    ["30s", 30_000],
    ["15m", 900_000],
    ["1h", 3_600_000],
    ["7d", 604_800_000],
  ])("%s", (value, expected) => {
    expect(parseDuration("X", value)).toBe(expected);
  });

  test.each(["", "0m", "15", "m", "1.5h", "-1s", "15 m", "1w"])("%j 거부", (value) => {
    expect(() => parseDuration("X", value)).toThrow(ConfigError);
  });
});
