import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt, SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { cookieHeader, login, parseSetCookies } from "../testing/http.ts";
import { createTestWallet, type TestWallet } from "../testing/siwe.ts";
import { createTestApp, type TestApp } from "../testing/test-app.ts";
import { hashRefreshToken } from "./token.service.ts";

const EPOCH = "Thu, 01 Jan 1970 00:00:00 GMT";

function postRefresh(ctx: TestApp, refresh: string | undefined) {
  const pending = request(ctx.server).post("/api/auth/refresh").set("Origin", ctx.config.webOrigin);
  return refresh === undefined
    ? pending
    : pending.set("Cookie", cookieHeader({ erbdi_refresh: refresh }));
}

/** 가입한 사용자로 로그인해 refresh를 받는다. */
async function loginRegistered(ctx: TestApp, wallet: TestWallet): Promise<string> {
  await ctx.users.create(
    { name: "이름", department: "부서", contact: "연락처", walletAddress: wallet.address },
    { hash: "0".repeat(64), expiresAt: new Date(Date.now() + 60_000) },
  );
  const { refresh } = await login(ctx, wallet);
  if (refresh === undefined) {
    throw new Error("refresh 쿠키가 없다");
  }
  return refresh;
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

  test("새 access·refresh 쿠키를 주고 users의 해시를 새 것으로 바꾼다", async () => {
    const wallet = createTestWallet();
    const first = await loginRegistered(ctx, wallet);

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
    expect(decodeJwt(cookies.erbdi_access?.value ?? "").sub).toBe(wallet.address);
    expect(ctx.users.storedRefresh(wallet.address)?.hash).toBe(hashRefreshToken(second));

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
      const response = await postRefresh(ctx, refresh).expect(204);
      refresh = parseSetCookies(response).erbdi_refresh?.value ?? "";
    }
    expect(ctx.users.storedRefresh(wallet.address)?.hash).toBe(hashRefreshToken(refresh));
  });

  test("이전 refresh를 다시 쓰면 해시를 비우고, 새 refresh도 쓸 수 없다(다시 로그인)", async () => {
    const wallet = createTestWallet();
    const first = await loginRegistered(ctx, wallet);
    const rotated = await postRefresh(ctx, first).expect(204);
    const second = parseSetCookies(rotated).erbdi_refresh?.value ?? "";

    await expectInvalid(postRefresh(ctx, first));
    expect(ctx.users.storedRefresh(wallet.address)).toBeNull();

    await expectInvalid(postRefresh(ctx, second));

    // 다시 로그인하면 새 refresh로 갱신된다.
    const { refresh: third } = await login(ctx, wallet);
    await postRefresh(ctx, third).expect(204);
  });

  test("같은 refresh로 두 번 갱신하면 한 번만 성공한다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const results = await Promise.all([postRefresh(ctx, refresh), postRefresh(ctx, refresh)]);
    expect(results.map((result) => result.status).toSorted((a, b) => a - b)).toEqual([204, 401]);
    expect(ctx.users.storedRefresh(wallet.address)).toBeNull();
  });

  test("만료된 refresh는 거부하고 해시를 비운다", async () => {
    const short = await createTestApp({ config: { refreshTokenTtlMs: 1000 } });
    try {
      const wallet = createTestWallet();
      const refresh = await loginRegistered(short, wallet);
      await sleep(2100);
      await expectInvalid(postRefresh(short, refresh));
      expect(short.users.storedRefresh(wallet.address)).toBeNull();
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

  test("위조한 refresh는 거부하고 그 사용자의 refresh는 그대로 둔다", async () => {
    const wallet = createTestWallet();
    const refresh = await loginRegistered(ctx, wallet);
    const forged = await new SignJWT()
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(wallet.address)
      .setJti("forged")
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode("attacker-secret-0123456789abcdef!"));

    await expectInvalid(postRefresh(ctx, forged));
    await expectInvalid(postRefresh(ctx, "garbage"));
    expect(ctx.users.storedRefresh(wallet.address)?.hash).toBe(hashRefreshToken(refresh));
    await postRefresh(ctx, refresh).expect(204);
  });

  test("access token을 refresh 쿠키에 넣어도 통하지 않는다", async () => {
    const wallet = createTestWallet();
    await loginRegistered(ctx, wallet);
    const { access } = await login(ctx, wallet);
    await expectInvalid(postRefresh(ctx, access));
  });

  test("다른 브라우저에서 로그인하면 앞 브라우저의 갱신은 재사용으로 처리된다(사용자당 1개)", async () => {
    const wallet = createTestWallet();
    const browserA = await loginRegistered(ctx, wallet);
    const { refresh: browserB } = await login(ctx, wallet);

    await expectInvalid(postRefresh(ctx, browserA));
    await expectInvalid(postRefresh(ctx, browserB));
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
    expect(ctx.users.storedRefresh(wallet.address)?.hash).toBe(hashRefreshToken(refresh));
  });
});
