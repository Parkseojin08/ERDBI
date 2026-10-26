import { parseDurationMs } from "@erbdi/shared";
import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig, parseDuration } from "./config.ts";

const REQUIRED = {
  CONTRACT_ADDRESS: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  DATABASE_URL: "postgres://user:pw@127.0.0.1:5432/erbdi",
  JWT_ACCESS_SECRET: "a".repeat(64),
  JWT_REFRESH_SECRET: "b".repeat(64),
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_ACCESS_KEY_ID: "access-key-id",
  R2_SECRET_ACCESS_KEY: "secret-access-key",
  R2_BUCKET: "erbdi",
};

describe("loadConfig", () => {
  test("비밀값 외에는 구현 계획 4.1의 기본값을 쓴다", () => {
    expect(loadConfig({ ...REQUIRED, NONCE_TTL: "", PHOTO_MAX_BYTES: "" })).toEqual({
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
      refreshAbsoluteTtlMs: 30 * 86_400_000,
      nonceTtlMs: 5 * 60_000,
      r2: {
        accountId: REQUIRED.R2_ACCOUNT_ID,
        accessKeyId: REQUIRED.R2_ACCESS_KEY_ID,
        secretAccessKey: REQUIRED.R2_SECRET_ACCESS_KEY,
        bucket: REQUIRED.R2_BUCKET,
      },
      photoMaxBytes: 5 * 1024 * 1024,
    });
  });

  test("지정한 값을 읽는다", () => {
    const config = loadConfig({
      ...REQUIRED,
      API_PORT: "3100",
      WEB_ORIGIN: "http://127.0.0.1:5173",
      ACCESS_TOKEN_TTL: "30s",
      REFRESH_TOKEN_TTL: "1d",
      REFRESH_ABSOLUTE_TTL: "14d",
      NONCE_TTL: "2m",
      PHOTO_MAX_BYTES: "1048576",
    });
    expect(config.photoMaxBytes).toBe(1_048_576);
    expect(config.apiPort).toBe(3100);
    expect(config.webOrigin).toBe("http://127.0.0.1:5173");
    expect(config.accessTokenTtlMs).toBe(30_000);
    expect(config.refreshTokenTtlMs).toBe(86_400_000);
    expect(config.refreshAbsoluteTtlMs).toBe(14 * 86_400_000);
    expect(config.nonceTtlMs).toBe(120_000);
  });

  test.each([
    ["JWT 비밀값 없음", { JWT_ACCESS_SECRET: undefined }],
    ["JWT 비밀값이 짧음", { JWT_REFRESH_SECRET: "short" }],
    ["JWT 비밀값이 16진수 63자", { JWT_ACCESS_SECRET: "c".repeat(63) }],
    ["JWT 비밀값이 64자지만 16진수가 아님", { JWT_REFRESH_SECRET: "g".repeat(64) }],
    ["JWT 비밀값이 이전 기준 32자", { JWT_ACCESS_SECRET: "c".repeat(32) }],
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
    ["절대 만료 기간 형식 오류", { REFRESH_ABSOLUTE_TTL: "30" }],
    ["R2 계정 ID 없음", { R2_ACCOUNT_ID: "" }],
    ["R2 계정 ID가 URL", { R2_ACCOUNT_ID: "https://example.r2.cloudflarestorage.com" }],
    ["R2 접근 키 없음", { R2_ACCESS_KEY_ID: undefined }],
    ["R2 비밀 키 없음", { R2_SECRET_ACCESS_KEY: " " }],
    ["R2 버킷 없음", { R2_BUCKET: "" }],
    ["사진 크기 상한이 0", { PHOTO_MAX_BYTES: "0" }],
    ["사진 크기 상한이 숫자가 아님", { PHOTO_MAX_BYTES: "5MB" }],
  ])("%s: ConfigError", (_name, override) => {
    expect(() => loadConfig({ ...REQUIRED, ...override })).toThrow(ConfigError);
  });

  test("JWT 비밀값은 16진수 64자 이상이면 대소문자와 길이에 관계없이 받는다", () => {
    const config = loadConfig({
      ...REQUIRED,
      JWT_ACCESS_SECRET: "0123456789ABCDEF".repeat(4),
      JWT_REFRESH_SECRET: "0123456789abcdef".repeat(8),
    });
    expect(config.jwtAccessSecret).toHaveLength(64);
    expect(config.jwtRefreshSecret).toHaveLength(128);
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

  test.each(["", "0m", "15", "m", "1.5h", "-1s", "15 m", "1w", "01m", "15M"])(
    "%j 거부",
    (value) => {
      expect(() => parseDuration("X", value)).toThrow(ConfigError);
    },
  );

  test("오류 문구는 설정값 이름과 형식 예시를 담는다(수집기와 같은 예시)", () => {
    expect(() => parseDuration("NONCE_TTL", "5")).toThrow(
      "NONCE_TTL: 기간 형식이 아니다(예: 60s, 15m, 1h, 7d)",
    );
  });

  test.each(["30s", "15m", "1h", "7d", "", "0m", "1.5h", "1w"])(
    "%j: 공용 parseDurationMs와 같은 값이다",
    (value) => {
      const shared = parseDurationMs(value);
      if (shared === null) {
        expect(() => parseDuration("X", value)).toThrow(ConfigError);
      } else {
        expect(parseDuration("X", value)).toBe(shared);
      }
    },
  );
});
