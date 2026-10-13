import { setTimeout as sleep } from "node:timers/promises";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { cookieHeader, login } from "../testing/http.ts";
import { createTestWallet } from "../testing/siwe.ts";
import { createTestApp, type TestApp } from "../testing/test-app.ts";

async function expectUnauthenticated(pending: request.Test): Promise<void> {
  const response = await pending.expect(401);
  expect(response.headers["content-type"]).toContain("application/problem+json");
  expect(response.body).toMatchObject({
    type: "urn:erbdi:problem:unauthenticated",
    status: 401,
    code: "unauthenticated",
    instance: "/api/me",
  });
}

describe("GET /api/me", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(() => {
    ctx.chain.admins.clear();
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const getMe = (access: string) =>
    request(ctx.server)
      .get("/api/me")
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  test("가입 전: registered false, user null", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);

    const response = await getMe(access).expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      address: wallet.address,
      registered: false,
      isAdmin: false,
      user: null,
    });
  });

  test("가입한 사용자: 가입 정보를 돌려주고 refresh 해시 같은 내부 값은 넣지 않는다", async () => {
    const wallet = createTestWallet();
    const created = await ctx.users.create(
      {
        name: "홍길동",
        department: "장비팀",
        contact: "010-1234-5678",
        walletAddress: wallet.address,
      },
      { hash: "0".repeat(64), expiresAt: new Date(Date.now() + 60_000) },
    );
    const { access } = await login(ctx, wallet);

    const response = await getMe(access).expect(200);
    expect(response.body).toEqual({
      address: wallet.address,
      registered: true,
      isAdmin: false,
      user: {
        id: created?.id,
        name: "홍길동",
        department: "장비팀",
        contact: "010-1234-5678",
      },
    });
  });

  test("관리자 여부는 요청마다 컨트랙트 조회로 정한다(등록·해제가 바로 반영)", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const calls = ctx.chain.calls;

    expect((await getMe(access).expect(200)).body.isAdmin).toBe(false);
    ctx.chain.admins.add(wallet.address);
    expect((await getMe(access).expect(200)).body.isAdmin).toBe(true);
    ctx.chain.admins.delete(wallet.address);
    expect((await getMe(access).expect(200)).body.isAdmin).toBe(false);
    expect(ctx.chain.calls).toBe(calls + 3);
  });

  test("노드를 읽지 못하면 chain-unavailable(503)", async () => {
    const { access } = await login(ctx, createTestWallet());
    ctx.chain.unavailable = true;
    const response = await getMe(access).expect(503);
    expect(response.body).toMatchObject({ status: 503, code: "chain-unavailable" });
  });

  test("쿠키가 없으면 unauthenticated", async () => {
    await expectUnauthenticated(request(ctx.server).get("/api/me"));
  });

  test("위조한 토큰은 unauthenticated", async () => {
    const wallet = createTestWallet();
    const forged = await new SignJWT()
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(wallet.address)
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("attacker-secret-0123456789abcdef!"));
    await expectUnauthenticated(getMe(forged));
    await expectUnauthenticated(getMe("garbage"));
  });

  test("refresh token을 access 쿠키에 넣어도 통하지 않는다", async () => {
    const wallet = createTestWallet();
    await ctx.users.create(
      { name: "이름", department: "부서", contact: "연락처", walletAddress: wallet.address },
      { hash: "0".repeat(64), expiresAt: new Date(Date.now() + 60_000) },
    );
    const { refresh } = await login(ctx, wallet);
    expect(refresh).toBeDefined();
    await expectUnauthenticated(getMe(refresh ?? ""));
  });

  test("access가 만료되면 unauthenticated", async () => {
    const short = await createTestApp({ config: { accessTokenTtlMs: 1000 } });
    try {
      const { access } = await login(short, createTestWallet());
      const me = () =>
        request(short.server)
          .get("/api/me")
          .set("Cookie", cookieHeader({ erbdi_access: access }));
      await me().expect(200);
      await sleep(2100);
      const response = await me().expect(401);
      expect(response.body.code).toBe("unauthenticated");
    } finally {
      await short.app.close();
    }
  });

  test("Authorization 헤더의 토큰은 받지 않는다(쿠키만)", async () => {
    const { access } = await login(ctx, createTestWallet());
    await expectUnauthenticated(
      request(ctx.server).get("/api/me").set("Authorization", `Bearer ${access}`),
    );
  });
});
