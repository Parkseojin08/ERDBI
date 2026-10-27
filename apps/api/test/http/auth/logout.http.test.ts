import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt, SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login, parseSetCookies } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const EPOCH = "Thu, 01 Jan 1970 00:00:00 GMT";

function postLogout(ctx: TestApp, cookies: Record<string, string>) {
  const pending = request(ctx.server).post("/api/auth/logout").set("Origin", ctx.config.webOrigin);
  return Object.keys(cookies).length === 0 ? pending : pending.set("Cookie", cookieHeader(cookies));
}

async function loginRegistered(
  ctx: TestApp,
  wallet: TestWallet,
): Promise<{ access: string; refresh: string }> {
  await ctx.users.create(
    { name: "이름", department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
    testSession(),
  );
  const { access, refresh } = await login(ctx, wallet);
  if (refresh === undefined) {
    throw new Error("refresh 쿠키가 없다");
  }
  return { access, refresh };
}

async function expectLoggedOut(pending: request.Test): Promise<void> {
  const response = await pending.expect(204);
  expect(response.text).toBe("");
  const cookies = parseSetCookies(response);
  expect(cookies.erbdi_access).toMatchObject({
    value: "",
    attributes: { path: "/api", expires: EPOCH, httponly: true, secure: true, samesite: "Strict" },
  });
  expect(cookies.erbdi_refresh).toMatchObject({
    value: "",
    attributes: {
      path: "/api/auth",
      expires: EPOCH,
      httponly: true,
      secure: true,
      samesite: "Strict",
    },
  });
}

/** 진짜 refresh 비밀값으로 서명했지만 sub(지갑 주소)와 sid(세션)의 주인이 다른 토큰 */
function mixedRefresh(ctx: TestApp, subject: string, sessionId: string): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setJti("00000000-0000-4000-8000-0000000000aa")
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(new TextEncoder().encode(ctx.config.jwtRefreshSecret));
}

/** refresh가 가리키는 세션 식별자 */
function sessionIdOf(refresh: string): string {
  return String(decodeJwt(refresh).sid);
}

describe("POST /api/auth/logout", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("refresh 쿠키의 세션 행을 지우고 두 쿠키를 지운다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    expect(ctx.users.session(sessionIdOf(session.refresh))).toBeDefined();

    await expectLoggedOut(
      postLogout(ctx, { erbdi_access: session.access, erbdi_refresh: session.refresh }),
    );
    expect(ctx.users.session(sessionIdOf(session.refresh))).toBeUndefined();
    // 가입 정보는 그대로다.
    expect(await ctx.users.findByWalletAddress(wallet.address)).not.toBeNull();
  });

  test("한 브라우저의 로그아웃은 같은 지갑의 다른 브라우저 세션을 끝내지 않는다", async () => {
    const wallet = createTestWallet();
    const browserA = await loginRegistered(ctx, wallet);
    const browserB = await login(ctx, wallet);

    await expectLoggedOut(
      postLogout(ctx, { erbdi_access: browserA.access, erbdi_refresh: browserA.refresh }),
    );
    expect(ctx.users.session(sessionIdOf(browserA.refresh))).toBeUndefined();
    expect(ctx.users.session(sessionIdOf(browserB.refresh ?? ""))).toBeDefined();

    await request(ctx.server)
      .post("/api/auth/refresh")
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_refresh: browserB.refresh ?? "" }))
      .expect(204);
  });

  test("로그아웃한 refresh로는 갱신할 수 없다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    await postLogout(ctx, { erbdi_access: session.access, erbdi_refresh: session.refresh });

    const response = await request(ctx.server)
      .post("/api/auth/refresh")
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_refresh: session.refresh }))
      .expect(401);
    expect(response.body.code).toBe("refresh-token-invalid");
  });

  test("access가 만료됐어도 refresh 쿠키의 세션을 지운다", async () => {
    const short = await createTestApp({ config: { accessTokenTtlMs: 1000 } });
    try {
      const wallet = createTestWallet();
      const session = await loginRegistered(short, wallet);
      await sleep(2100);
      await expectLoggedOut(
        postLogout(short, { erbdi_access: session.access, erbdi_refresh: session.refresh }),
      );
      expect(short.users.session(sessionIdOf(session.refresh))).toBeUndefined();
    } finally {
      await short.app.close();
    }
  });

  test("refresh 쿠키 없이 access만 있으면 세션을 지우지 않는다(쿠키만 지움)", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    await expectLoggedOut(postLogout(ctx, { erbdi_access: session.access }));
    expect(ctx.users.session(sessionIdOf(session.refresh))).toBeDefined();
  });

  test("가입 전 지갑도 로그아웃할 수 있다(쿠키만 지움)", async () => {
    const { access } = await login(ctx, createTestWallet());
    await expectLoggedOut(postLogout(ctx, { erbdi_access: access }));
  });

  test("쿠키가 없어도 204이고 쿠키를 지운다", async () => {
    await expectLoggedOut(postLogout(ctx, {}));
  });

  test("sub와 sid의 주인이 다른 refresh로 로그아웃해도 남의 세션은 남는다", async () => {
    const owner = createTestWallet();
    const ownerSession = await loginRegistered(ctx, owner);
    const other = createTestWallet();
    const otherSession = await loginRegistered(ctx, other);
    const mixed = await mixedRefresh(ctx, other.address, sessionIdOf(ownerSession.refresh));

    await expectLoggedOut(postLogout(ctx, { erbdi_refresh: mixed }));
    expect(ctx.users.session(sessionIdOf(ownerSession.refresh))).toBeDefined();
    // 토큰의 sub 쪽 사용자의 세션도 건드리지 않는다(sid가 그 사용자 것이 아니다).
    expect(ctx.users.session(sessionIdOf(otherSession.refresh))).toBeDefined();

    // 자기 세션은 지금처럼 지워진다.
    await expectLoggedOut(postLogout(ctx, { erbdi_refresh: ownerSession.refresh }));
    expect(ctx.users.session(sessionIdOf(ownerSession.refresh))).toBeUndefined();
  });

  test("위조한 쿠키로는 다른 사용자를 로그아웃시킬 수 없다", async () => {
    const wallet = createTestWallet();
    await loginRegistered(ctx, wallet);
    const before = ctx.users.sessions(wallet.address).map((row) => ({ ...row }));

    await expectLoggedOut(postLogout(ctx, { erbdi_access: "garbage", erbdi_refresh: "garbage" }));
    expect(ctx.users.sessions(wallet.address)).toEqual(before);
  });

  test("다시 로그인하면 새 세션의 refresh를 받는다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    await postLogout(ctx, { erbdi_access: session.access, erbdi_refresh: session.refresh });

    const again = await login(ctx, wallet);
    expect(again.refresh).toBeDefined();
    expect(sessionIdOf(again.refresh ?? "")).not.toBe(sessionIdOf(session.refresh));
    expect(ctx.users.session(sessionIdOf(again.refresh ?? ""))).toBeDefined();
  });

  test("Origin이 웹 주소가 아니면 로그아웃시키지 않는다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    const response = await request(ctx.server)
      .post("/api/auth/logout")
      .set("Origin", "http://evil.example")
      .set("Cookie", cookieHeader({ erbdi_access: session.access, erbdi_refresh: session.refresh }))
      .expect(403);
    expect(response.body.code).toBe("origin-not-allowed");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(ctx.users.session(sessionIdOf(session.refresh))).toBeDefined();
  });
});
