import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt, SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hashRefreshToken } from "../../../src/auth/token/token.service.ts";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login, parseSetCookies } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const EPOCH = "Thu, 01 Jan 1970 00:00:00 GMT";

function postRefresh(ctx: TestApp, refresh: string | undefined) {
  const pending = request(ctx.server).post("/api/auth/refresh").set("Origin", ctx.config.webOrigin);
  return refresh === undefined
    ? pending
    : pending.set("Cookie", cookieHeader({ erbdi_refresh: refresh }));
}

/** 시험 사용자 행을 만든다(가입 때 만든 세션 1개는 어느 토큰과도 맞지 않는다). */
async function register(ctx: TestApp, wallet: TestWallet): Promise<void> {
  await ctx.users.create(
    { name: "이름", department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
    testSession(),
  );
}

/** 이미 가입한 사용자로 새 브라우저에서 로그인해 refresh를 받는다. */
async function loginAgain(ctx: TestApp, wallet: TestWallet): Promise<string> {
  const { refresh } = await login(ctx, wallet);
  if (refresh === undefined) {
    throw new Error("refresh 쿠키가 없다");
  }
  return refresh;
}

/** 가입한 사용자로 로그인해 refresh를 받는다. */
async function loginRegistered(ctx: TestApp, wallet: TestWallet): Promise<string> {
  await register(ctx, wallet);
  return loginAgain(ctx, wallet);
}

/** refresh가 가리키는 세션 식별자 */
function sessionIdOf(refresh: string): string {
  return String(decodeJwt(refresh).sid);
}

async function rotate(ctx: TestApp, refresh: string): Promise<string> {
  const response = await postRefresh(ctx, refresh).expect(204);
  return parseSetCookies(response).erbdi_refresh?.value ?? "";
}

async function expectInvalid(pending: request.Test): Promise<void> {
  const response = await pending.expect(401);
  expect(response.headers["content-type"]).toContain("application/problem+json");
  expect(response.body).toMatchObject({
    type: "urn:erbdi:problem:refresh-token-invalid",
    status: 401,
    code: "refresh-token-invalid",
    instance: "/api/auth/refresh",
  });
  // 쓸 수 없는 쿠키를 둘 다 지운다(설정할 때와 같은 Path).
  const cookies = parseSetCookies(response);
  expect(cookies.erbdi_access).toMatchObject({
    value: "",
    attributes: { path: "/api", expires: EPOCH },
  });
  expect(cookies.erbdi_refresh).toMatchObject({
    value: "",
    attributes: { path: "/api/auth", expires: EPOCH },
  });
}

describe("POST /api/auth/refresh", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("새 access·refresh 쿠키를 주고 같은 세션 행의 해시를 새 것으로 바꾼다", async () => {
    const wallet = createTestWallet();
    const first = await loginRegistered(ctx, wallet);
    const sessionId = sessionIdOf(first);

    const response = await postRefresh(ctx, first).expect(204);
    expect(response.text).toBe("");
    expect(response.headers["cache-control"]).toBe("no-store");

    const cookies = parseSetCookies(response);
    expect(cookies.erbdi_access?.attributes).toEqual({
      "max-age": "900",
      path: "/api",
      expires: expect.any(String),
      httponly: true,
      secure: true,
      samesite: "Strict",
    });
    expect(cookies.erbdi_refresh?.attributes).toEqual({
      "max-age": "604800",
      path: "/api/auth",
      expires: expect.any(String),
      httponly: true,
      secure: true,
      samesite: "Strict",
    });
    const second = cookies.erbdi_refresh?.value ?? "";
    expect(second).not.toBe(first);
    expect(decodeJwt(second).sub).toBe(wallet.address);
    // 회전해도 세션은 같다(sid 그대로, 행의 해시만 바뀐다).
    expect(sessionIdOf(second)).toBe(sessionId);
    expect(ctx.users.session(sessionId)?.hash).toBe(hashRefreshToken(second));
    expect(decodeJwt(cookies.erbdi_access?.value ?? "").sub).toBe(wallet.address);

    // 새 access로 내 정보를 읽을 수 있다.
    await request(ctx.server)
      .get("/api/me")
      .set("Cookie", cookieHeader({ erbdi_access: cookies.erbdi_access?.value ?? "" }))
      .expect(200);
  });

  test("받은 refresh로 이어서 갱신할 수 있다", async () => {
    const wallet = createTestWallet();
    let refresh = await loginRegistered(ctx, wallet);
    for (let round = 0; round < 3; round += 1) {
      refresh = await rotate(ctx, refresh);
    }
    expect(ctx.users.session(sessionIdOf(refresh))?.hash).toBe(hashRefreshToken(refresh));
  });

  test("이전 refresh를 다시 쓰면(재사용) 그 세션을 지우고, 새 refresh도 쓸 수 없다(다시 로그인)", async () => {
    const wallet = createTestWallet();
    const first = await loginRegistered(ctx, wallet);
    const second = await rotate(ctx, first);

    await expectInvalid(postRefresh(ctx, first));
    expect(ctx.users.session(sessionIdOf(first))).toBeUndefined();

    await expectInvalid(postRefresh(ctx, second));

    // 다시 로그인하면 새 세션의 refresh로 갱신된다.
    const third = await loginAgain(ctx, wallet);
    expect(sessionIdOf(third)).not.toBe(sessionIdOf(first));
    await postRefresh(ctx, third).expect(204);
  });

  test("같은 refresh로 두 번 갱신하면 한 번만 성공하고 그 세션은 재사용으로 지운다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const results = await Promise.all([postRefresh(ctx, refresh), postRefresh(ctx, refresh)]);
    expect(results.map((result) => result.status).toSorted((a, b) => a - b)).toEqual([204, 401]);
    expect(ctx.users.session(sessionIdOf(refresh))).toBeUndefined();
  });

  test("유휴 만료가 지난 refresh는 거부하고 그 세션을 지운다", async () => {
    const short = await createTestApp({ config: { refreshTokenTtlMs: 1000 } });
    try {
      const wallet = createTestWallet();
      const refresh = await loginRegistered(short, wallet);
      await sleep(2100);
      await expectInvalid(postRefresh(short, refresh));
      expect(short.users.session(sessionIdOf(refresh))).toBeUndefined();
    } finally {
      await short.app.close();
    }
  });

  test("절대 만료가 지나면 유휴 만료 전이어도 갱신을 거부하고 그 세션을 지운다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const session = ctx.users.session(sessionIdOf(refresh));
    if (session === undefined) {
      throw new Error("세션이 없다");
    }
    // 유휴 만료(7일 뒤)는 그대로 두고 절대 만료만 지난 상태로 만든다.
    session.absoluteExpiresAt = new Date(Date.now() - 1000);
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());

    await expectInvalid(postRefresh(ctx, refresh));
    expect(ctx.users.session(sessionIdOf(refresh))).toBeUndefined();
    // 다시 지갑 서명으로 로그인하면 새 세션을 받는다.
    await postRefresh(ctx, await loginAgain(ctx, wallet)).expect(204);
  });

  test("절대 수명이 지나면 회전을 이어 와도 갱신이 끝난다(REFRESH_ABSOLUTE_TTL)", async () => {
    const short = await createTestApp({ config: { refreshAbsoluteTtlMs: 3000 } });
    try {
      const wallet = createTestWallet();
      const issued = await loginRegistered(short, wallet);
      // 절대 만료가 가까우면 쿠키 수명도 그때까지로 줄어든다(7일이 아니다).
      const rotated = await postRefresh(short, issued).expect(204);
      const cookie = parseSetCookies(rotated).erbdi_refresh;
      const maxAge = Number(cookie?.attributes["max-age"]);
      expect(maxAge).toBeGreaterThan(0);
      expect(maxAge).toBeLessThanOrEqual(3);

      await sleep(3100);
      await expectInvalid(postRefresh(short, cookie?.value ?? ""));
      expect(short.users.session(sessionIdOf(issued))).toBeUndefined();
    } finally {
      await short.app.close();
    }
  });

  test("회전한 refresh의 만료는 세션의 절대 만료를 넘지 않는다", async () => {
    const short = await createTestApp({ config: { refreshAbsoluteTtlMs: 60_000 } });
    try {
      const wallet = createTestWallet();
      let refresh = await loginRegistered(short, wallet);
      const session = short.users.session(sessionIdOf(refresh));
      const absolute = session?.absoluteExpiresAt.getTime() ?? 0;
      expect(session?.expiresAt.getTime()).toBe(absolute);
      for (let round = 0; round < 2; round += 1) {
        refresh = await rotate(short, refresh);
        const exp = (decodeJwt(refresh).exp ?? 0) * 1000;
        expect(exp).toBeLessThanOrEqual(absolute);
        const row = short.users.session(sessionIdOf(refresh));
        expect(row?.expiresAt.getTime()).toBe(exp);
        // 절대 만료는 회전해도 그대로다.
        expect(row?.absoluteExpiresAt.getTime()).toBe(absolute);
      }
    } finally {
      await short.app.close();
    }
  });

  test("refresh 쿠키가 없으면 거부한다", async () => {
    await expectInvalid(postRefresh(ctx, undefined));
  });

  test("가입 전 지갑은 refresh가 없어 갱신할 수 없다", async () => {
    const { access, refresh } = await login(ctx, createTestWallet());
    expect(refresh).toBeUndefined();
    await expectInvalid(
      request(ctx.server)
        .post("/api/auth/refresh")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookieHeader({ erbdi_access: access })),
    );
  });

  test("위조한 refresh는 거부하고 그 세션은 그대로 둔다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const forged = await new SignJWT({ sid: sessionIdOf(refresh) })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(wallet.address)
      .setJti("forged")
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode("e".repeat(64)));

    await expectInvalid(postRefresh(ctx, forged));
    await expectInvalid(postRefresh(ctx, "garbage"));
    expect(ctx.users.session(sessionIdOf(refresh))?.hash).toBe(hashRefreshToken(refresh));
    await postRefresh(ctx, refresh).expect(204);
  });

  test("sid가 없는 이전 형식 refresh는 서명이 맞아도 거부한다", async () => {
    const wallet = createTestWallet();
    await register(ctx, wallet);
    const legacy = await new SignJWT()
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(wallet.address)
      .setJti("00000000-0000-4000-8000-000000000000")
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode(ctx.config.jwtRefreshSecret));
    await expectInvalid(postRefresh(ctx, legacy));
  });

  test("지갑 주소와 세션 주인이 다른 refresh는 그 세션을 건드리지 못한다", async () => {
    const owner = createTestWallet();
    const ownerRefresh = await loginRegistered(ctx, owner);
    const other = createTestWallet();
    await register(ctx, other);
    // 서명은 맞지만(같은 비밀값) 지갑 주소가 세션 주인과 다르다.
    const mixed = await new SignJWT({ sid: sessionIdOf(ownerRefresh) })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(other.address)
      .setJti("00000000-0000-4000-8000-000000000001")
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode(ctx.config.jwtRefreshSecret));
    await expectInvalid(postRefresh(ctx, mixed));
    await postRefresh(ctx, ownerRefresh).expect(204);
  });

  test("access token을 refresh 쿠키에 넣어도 통하지 않는다", async () => {
    const wallet = createTestWallet();
    await loginRegistered(ctx, wallet);
    const { access } = await login(ctx, wallet);
    await expectInvalid(postRefresh(ctx, access));
  });

  describe("여러 브라우저·기기 동시 로그인 (2026-10-23 결정)", () => {
    test("같은 지갑으로 두 브라우저에서 로그인하면 각자 세션이 생기고 각자 갱신된다", async () => {
      const wallet = createTestWallet();
      let browserA = await loginRegistered(ctx, wallet);
      let browserB = await loginAgain(ctx, wallet);
      expect(sessionIdOf(browserA)).not.toBe(sessionIdOf(browserB));

      for (let round = 0; round < 2; round += 1) {
        browserA = await rotate(ctx, browserA);
        browserB = await rotate(ctx, browserB);
      }
      expect(ctx.users.session(sessionIdOf(browserA))?.hash).toBe(hashRefreshToken(browserA));
      expect(ctx.users.session(sessionIdOf(browserB))?.hash).toBe(hashRefreshToken(browserB));
    });

    test("한 브라우저의 재사용 감지는 그 세션만 끊고 다른 브라우저는 계속 갱신된다", async () => {
      const wallet = createTestWallet();
      const stolen = await loginRegistered(ctx, wallet);
      let browserB = await loginAgain(ctx, wallet);
      const browserA = await rotate(ctx, stolen);

      // A 세션의 이전 refresh가 다시 오면 A 세션만 지운다.
      await expectInvalid(postRefresh(ctx, stolen));
      await expectInvalid(postRefresh(ctx, browserA));
      expect(ctx.users.session(sessionIdOf(browserA))).toBeUndefined();

      browserB = await rotate(ctx, browserB);
      expect(ctx.users.session(sessionIdOf(browserB))?.hash).toBe(hashRefreshToken(browserB));
    });

    test("새 브라우저 로그인은 앞 브라우저의 refresh를 무효로 하지 않는다", async () => {
      const wallet = createTestWallet();
      const browserA = await loginRegistered(ctx, wallet);
      const browserB = await loginAgain(ctx, wallet);

      await postRefresh(ctx, browserA).expect(204);
      await postRefresh(ctx, browserB).expect(204);
    });
  });

  test("Origin이 웹 주소가 아니면 회전하지 않는다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const response = await request(ctx.server)
      .post("/api/auth/refresh")
      .set("Origin", "http://evil.example")
      .set("Cookie", cookieHeader({ erbdi_refresh: refresh }))
      .expect(403);
    expect(response.body.code).toBe("origin-not-allowed");
    expect(ctx.users.session(sessionIdOf(refresh))?.hash).toBe(hashRefreshToken(refresh));
  });
});
