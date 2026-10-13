import { decodeJwt, decodeProtectedHeader, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TEST_CONFIG } from "../testing/test-app.ts";
import { hashRefreshToken, TokenService } from "./token.service.ts";

const ADDRESS = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const NOW = new Date("2026-10-12T00:00:00.000Z");

/** 서명 끝부분을 바꾼다. */
function tamper(token: string): string {
  return `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
}

describe("TokenService", () => {
  let tokens: TokenService;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    tokens = new TokenService(TEST_CONFIG);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("access token은 지갑 주소만 담는다(역할·사용자 ID 없음)", async () => {
    const { token, maxAgeMs } = await tokens.issueAccessToken(ADDRESS);
    expect(maxAgeMs).toBe(15 * 60_000);
    expect(decodeProtectedHeader(token)).toEqual({ alg: "HS256" });
    expect(decodeJwt(token)).toEqual({
      sub: ADDRESS,
      iat: NOW.getTime() / 1000,
      exp: NOW.getTime() / 1000 + 15 * 60,
    });
  });

  test("refresh token은 지갑 주소와 jti를 담고, 해시·만료 시각이 함께 나온다", async () => {
    const issued = await tokens.issueRefreshToken(ADDRESS);
    const payload = decodeJwt(issued.token);
    expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "jti", "sub"]);
    expect(payload.sub).toBe(ADDRESS);
    expect(payload.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(issued.maxAgeMs).toBe(7 * 86_400_000);
    expect(issued.expiresAt).toEqual(new Date(NOW.getTime() + 7 * 86_400_000));
    expect(payload.exp).toBe(issued.expiresAt.getTime() / 1000);
    expect(issued.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.hash).toBe(hashRefreshToken(issued.token));
  });

  test("같은 시각에 발급한 refresh token도 서로 다르다", async () => {
    const [first, second] = await Promise.all([
      tokens.issueRefreshToken(ADDRESS),
      tokens.issueRefreshToken(ADDRESS),
    ]);
    expect(first.token).not.toBe(second.token);
    expect(first.hash).not.toBe(second.hash);
  });

  test("access token 검증: 만료 전에는 주소, 만료되면 null", async () => {
    const { token } = await tokens.issueAccessToken(ADDRESS);
    expect(await tokens.verifyAccessToken(token)).toBe(ADDRESS);
    vi.advanceTimersByTime(15 * 60_000 - 1000);
    expect(await tokens.verifyAccessToken(token)).toBe(ADDRESS);
    vi.advanceTimersByTime(1000);
    expect(await tokens.verifyAccessToken(token)).toBeNull();
  });

  test("두 토큰은 비밀값이 달라 서로 바꿔 쓸 수 없다", async () => {
    const access = await tokens.issueAccessToken(ADDRESS);
    const refresh = await tokens.issueRefreshToken(ADDRESS);
    expect(await tokens.verifyAccessToken(refresh.token)).toBeNull();
    expect(await tokens.verifyRefreshToken(access.token)).toBeNull();
  });

  test("refresh token 검증: 서명이 맞으면 만료 뒤에도 주소·해시를 돌려준다", async () => {
    const issued = await tokens.issueRefreshToken(ADDRESS);
    expect(await tokens.verifyRefreshToken(issued.token)).toEqual({
      address: ADDRESS,
      hash: issued.hash,
    });
    vi.advanceTimersByTime(8 * 86_400_000);
    expect(await tokens.verifyRefreshToken(issued.token)).toEqual({
      address: ADDRESS,
      hash: issued.hash,
    });
  });

  test.each([
    ["빈 값", ""],
    ["JWT가 아닌 값", "not-a-jwt"],
    [
      "서명 없는 토큰(alg none)",
      "eyJhbGciOiJub25lIn0.eyJzdWIiOiIweDcwOTk3OTcwYzUxODEyZGMzYTAxMGM3ZDAxYjUwZTBkMTdkYzc5YzgifQ.",
    ],
  ])("%s은 거부한다", async (_name, token) => {
    expect(await tokens.verifyAccessToken(token)).toBeNull();
    expect(await tokens.verifyRefreshToken(token)).toBeNull();
  });

  test("서명을 바꾼 토큰은 거부한다", async () => {
    const access = await tokens.issueAccessToken(ADDRESS);
    const refresh = await tokens.issueRefreshToken(ADDRESS);
    expect(await tokens.verifyAccessToken(tamper(access.token))).toBeNull();
    expect(await tokens.verifyRefreshToken(tamper(refresh.token))).toBeNull();
  });

  test("다른 비밀값으로 서명한 토큰은 거부한다", async () => {
    const other = new TokenService({
      ...TEST_CONFIG,
      jwtAccessSecret: "x".repeat(32),
      jwtRefreshSecret: "y".repeat(32),
    });
    expect(
      await tokens.verifyAccessToken((await other.issueAccessToken(ADDRESS)).token),
    ).toBeNull();
    expect(
      await tokens.verifyRefreshToken((await other.issueRefreshToken(ADDRESS)).token),
    ).toBeNull();
  });

  test("주소 형식이 아닌 sub는 거부한다", async () => {
    const key = new TextEncoder().encode(TEST_CONFIG.jwtAccessSecret);
    const sign = (sub: string) =>
      new SignJWT()
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(sub)
        .setExpirationTime("1h")
        .sign(key);
    expect(
      await tokens.verifyAccessToken(await sign("0x70997970C51812dc3A010C7d01b50e0d17dc79C8")),
    ).toBeNull();
    expect(await tokens.verifyAccessToken(await sign("admin"))).toBeNull();
    expect(await tokens.verifyAccessToken(await sign(ADDRESS))).toBe(ADDRESS);
  });
});
