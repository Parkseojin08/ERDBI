import { decodeJwt, decodeProtectedHeader, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TEST_CONFIG } from "../../testing/test-app.ts";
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

  test("새 세션 refresh는 지갑 주소·jti·sid를 담고, 해시·유휴 만료·절대 만료가 함께 나온다", async () => {
    const issued = await tokens.issueSessionRefreshToken(ADDRESS);
    const payload = decodeJwt(issued.token);
    expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "jti", "sid", "sub"]);
    expect(payload.sub).toBe(ADDRESS);
    expect(payload.jti).toMatch(/^[0-9a-f-]{36}$/);
    // 세션 식별자는 UUID v7이다(users.id와 같은 방식).
    expect(payload.sid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(payload.sid).toBe(issued.sessionId);
    expect(issued.maxAgeMs).toBe(7 * 86_400_000);
    expect(issued.expiresAt).toEqual(new Date(NOW.getTime() + 7 * 86_400_000));
    expect(issued.absoluteExpiresAt).toEqual(new Date(NOW.getTime() + 30 * 86_400_000));
    expect(payload.exp).toBe(issued.expiresAt.getTime() / 1000);
    expect(issued.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.hash).toBe(hashRefreshToken(issued.token));
  });

  test("새 세션마다 sid가 다르다", async () => {
    const [first, second] = await Promise.all([
      tokens.issueSessionRefreshToken(ADDRESS),
      tokens.issueSessionRefreshToken(ADDRESS),
    ]);
    expect(first.sessionId).not.toBe(second.sessionId);
    expect(first.token).not.toBe(second.token);
  });

  test("같은 세션·같은 시각에 발급한 refresh token도 서로 다르다(jti)", async () => {
    const session = await tokens.issueSessionRefreshToken(ADDRESS);
    const [first, second] = await Promise.all([
      tokens.issueRefreshToken(ADDRESS, session.sessionId, session.absoluteExpiresAt),
      tokens.issueRefreshToken(ADDRESS, session.sessionId, session.absoluteExpiresAt),
    ]);
    expect(first.token).not.toBe(second.token);
    expect(first.hash).not.toBe(second.hash);
    expect(first.sessionId).toBe(session.sessionId);
    expect(decodeJwt(first.token).sid).toBe(session.sessionId);
  });

  test("회전한 refresh의 만료는 지금 + 유휴 수명이고, 절대 만료를 넘지 않는다", async () => {
    const session = await tokens.issueSessionRefreshToken(ADDRESS);

    // 20일 뒤 회전: 지금 + 7일(27일째)이 절대 만료(30일째)보다 이르다.
    vi.advanceTimersByTime(20 * 86_400_000);
    const middle = await tokens.issueRefreshToken(
      ADDRESS,
      session.sessionId,
      session.absoluteExpiresAt,
    );
    expect(middle.expiresAt).toEqual(new Date(NOW.getTime() + 27 * 86_400_000));
    expect(middle.maxAgeMs).toBe(7 * 86_400_000);

    // 26일 뒤 회전: 지금 + 7일(33일째)이 절대 만료를 넘으므로 절대 만료(30일째)로 줄인다.
    vi.advanceTimersByTime(6 * 86_400_000);
    const late = await tokens.issueRefreshToken(
      ADDRESS,
      session.sessionId,
      session.absoluteExpiresAt,
    );
    expect(late.expiresAt).toEqual(session.absoluteExpiresAt);
    expect(late.maxAgeMs).toBe(4 * 86_400_000);
    expect(decodeJwt(late.token).exp).toBe(session.absoluteExpiresAt.getTime() / 1000);
  });

  test("절대 수명이 유휴 수명보다 짧으면 첫 refresh도 절대 만료까지다", async () => {
    const short = new TokenService({ ...TEST_CONFIG, refreshAbsoluteTtlMs: 86_400_000 });
    const issued = await short.issueSessionRefreshToken(ADDRESS);
    expect(issued.expiresAt).toEqual(issued.absoluteExpiresAt);
    expect(issued.maxAgeMs).toBe(86_400_000);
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
    const refresh = await tokens.issueSessionRefreshToken(ADDRESS);
    expect(await tokens.verifyAccessToken(refresh.token)).toBeNull();
    expect(await tokens.verifyRefreshToken(access.token)).toBeNull();
  });

  test("refresh token 검증: 서명이 맞으면 만료 뒤에도 주소·세션·해시를 돌려준다", async () => {
    const issued = await tokens.issueSessionRefreshToken(ADDRESS);
    const expected = { address: ADDRESS, sessionId: issued.sessionId, hash: issued.hash };
    expect(await tokens.verifyRefreshToken(issued.token)).toEqual(expected);
    vi.advanceTimersByTime(31 * 86_400_000);
    expect(await tokens.verifyRefreshToken(issued.token)).toEqual(expected);
  });

  test("sid가 없거나 UUID가 아닌 refresh(이전 형식 포함)는 거부한다", async () => {
    const key = new TextEncoder().encode(TEST_CONFIG.jwtRefreshSecret);
    const sign = (claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(ADDRESS)
        .setJti("00000000-0000-4000-8000-000000000000")
        .setExpirationTime("1h")
        .sign(key);
    expect(await tokens.verifyRefreshToken(await sign({}))).toBeNull();
    expect(await tokens.verifyRefreshToken(await sign({ sid: "session-1" }))).toBeNull();
    expect(await tokens.verifyRefreshToken(await sign({ sid: 1 }))).toBeNull();
    expect(
      await tokens.verifyRefreshToken(await sign({ sid: "0192f000-0000-7000-8000-000000000001" })),
    ).toMatchObject({ address: ADDRESS, sessionId: "0192f000-0000-7000-8000-000000000001" });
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
    const refresh = await tokens.issueSessionRefreshToken(ADDRESS);
    expect(await tokens.verifyAccessToken(tamper(access.token))).toBeNull();
    expect(await tokens.verifyRefreshToken(tamper(refresh.token))).toBeNull();
  });

  test("다른 비밀값으로 서명한 토큰은 거부한다", async () => {
    const other = new TokenService({
      ...TEST_CONFIG,
      jwtAccessSecret: "c".repeat(64),
      jwtRefreshSecret: "d".repeat(64),
    });
    expect(
      await tokens.verifyAccessToken((await other.issueAccessToken(ADDRESS)).token),
    ).toBeNull();
    expect(
      await tokens.verifyRefreshToken((await other.issueSessionRefreshToken(ADDRESS)).token),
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
