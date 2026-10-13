import { setTimeout as sleep } from "node:timers/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { cookieHeader, login, parseSetCookies } from "../testing/http.ts";
import { createTestWallet, type TestWallet } from "../testing/siwe.ts";
import { createTestApp, type TestApp } from "../testing/test-app.ts";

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
    { name: "이름", department: "부서", contact: "연락처", walletAddress: wallet.address },
    { hash: "0".repeat(64), expiresAt: new Date(Date.now() + 60_000) },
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

describe("POST /api/auth/logout", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("users의 해시를 비우고 두 쿠키를 지운다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    expect(ctx.users.storedRefresh(wallet.address)).not.toBeNull();

    await expectLoggedOut(
      postLogout(ctx, { erbdi_access: session.access, erbdi_refresh: session.refresh }),
    );
    expect(ctx.users.storedRefresh(wallet.address)).toBeNull();
    // 가입 정보는 그대로다.
    expect(await ctx.users.findByWalletAddress(wallet.address)).not.toBeNull();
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

  test("access가 만료됐어도 refresh 쿠키로 사용자를 확인해 해시를 비운다", async () => {
    const short = await createTestApp({ config: { accessTokenTtlMs: 1000 } });
    try {
      const wallet = createTestWallet();
      const session = await loginRegistered(short, wallet);
      await sleep(2100);
      await expectLoggedOut(
        postLogout(short, { erbdi_access: session.access, erbdi_refresh: session.refresh }),
      );
      expect(short.users.storedRefresh(wallet.address)).toBeNull();
    } finally {
      await short.app.close();
    }
  });

  test("가입 전 지갑도 로그아웃할 수 있다(쿠키만 지움)", async () => {
    const { access } = await login(ctx, createTestWallet());
    await expectLoggedOut(postLogout(ctx, { erbdi_access: access }));
  });

  test("쿠키가 없어도 204이고 쿠키를 지운다", async () => {
    await expectLoggedOut(postLogout(ctx, {}));
  });

  test("위조한 쿠키로는 다른 사용자를 로그아웃시킬 수 없다", async () => {
    const wallet = createTestWallet();
    await loginRegistered(ctx, wallet);
    const stored = ctx.users.storedRefresh(wallet.address);

    await expectLoggedOut(postLogout(ctx, { erbdi_access: "garbage", erbdi_refresh: "garbage" }));
    expect(ctx.users.storedRefresh(wallet.address)).toEqual(stored);
  });

  test("다시 로그인하면 새 refresh를 받는다", async () => {
    const wallet = createTestWallet();
    const session = await loginRegistered(ctx, wallet);
    await postLogout(ctx, { erbdi_access: session.access, erbdi_refresh: session.refresh });

    const again = await login(ctx, wallet);
    expect(again.refresh).toBeDefined();
    expect(ctx.users.storedRefresh(wallet.address)).not.toBeNull();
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
    expect(ctx.users.storedRefresh(wallet.address)).not.toBeNull();
  });
});
