import { decodeJwt } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { hashRefreshToken } from "../../../src/auth/token/token.service.ts";
import { cookieHeader, login, parseSetCookies } from "../../../src/testing/http.ts";
import { createTestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const VALID = { name: "홍길동", department: "장비팀", contact: "010-1234-5678" };

describe("POST /api/me (가입)", () => {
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

  const signup = (access: string, body: object) =>
    request(ctx.server)
      .post("/api/me")
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_access: access }))
      .send(body);

  test("가입하면 사용자 행을 만들고 refresh 쿠키를 설정한다", async () => {
    const wallet = createTestWallet();
    const { access, refresh: before } = await login(ctx, wallet);
    expect(before).toBeUndefined();

    const response = await signup(access, VALID).expect(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      address: wallet.address,
      registered: true,
      isAdmin: false,
      user: { ...VALID },
    });

    const cookies = parseSetCookies(response);
    expect(Object.keys(cookies)).toEqual(["erbdi_refresh"]);
    expect(cookies.erbdi_refresh?.attributes).toEqual({
      "max-age": "604800",
      path: "/api/auth",
      expires: expect.any(String),
      httponly: true,
      secure: true,
      samesite: "Strict",
    });
    const refresh = cookies.erbdi_refresh?.value ?? "";
    expect(decodeJwt(refresh).sub).toBe(wallet.address);

    // 지갑 주소는 소문자로, refresh는 해시로 저장한다.
    const stored = await ctx.users.findByWalletAddress(wallet.address);
    expect(stored).toMatchObject({ ...VALID, walletAddress: wallet.address });
    expect(wallet.address).toMatch(/^0x[0-9a-f]{40}$/);
    // 가입이 이 브라우저의 첫 세션이다.
    const payload = decodeJwt(refresh);
    expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "jti", "sid", "sub"]);
    const sessions = ctx.users.sessions(wallet.address);
    expect(sessions.map((row) => row.id)).toEqual([payload.sid]);
    expect(sessions[0]?.hash).toBe(hashRefreshToken(refresh));
    expect(sessions[0]?.expiresAt.getTime()).toBe((payload.exp ?? 0) * 1000);
    expect(sessions[0]?.absoluteExpiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });

  test("가입 뒤 GET /me는 가입 정보를 돌려준다", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const created = await signup(access, VALID).expect(201);

    const me = await request(ctx.server)
      .get("/api/me")
      .set("Cookie", cookieHeader({ erbdi_access: access }))
      .expect(200);
    expect(me.body).toEqual(created.body);
  });

  test("관리자 지갑이 가입하면 isAdmin이 true다", async () => {
    const wallet = createTestWallet();
    ctx.chain.admins.add(wallet.address);
    const { access } = await login(ctx, wallet);
    const response = await signup(access, VALID).expect(201);
    expect(response.body.isAdmin).toBe(true);
  });

  test("앞뒤 공백을 없애고 저장한다", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const response = await signup(access, {
      name: "  홍길동  ",
      department: "\t장비팀\n",
      contact: " 010-1234-5678 ",
    }).expect(201);
    expect(response.body.user).toMatchObject(VALID);
    expect(await ctx.users.findByWalletAddress(wallet.address)).toMatchObject(VALID);
  });

  test.each([
    ["이름이 빈 값", { ...VALID, name: "" }, "name"],
    ["이름이 공백만", { ...VALID, name: "   " }, "name"],
    ["부서가 공백만", { ...VALID, department: " \t " }, "department"],
    ["연락처가 전각 공백만", { ...VALID, contact: "　" }, "contact"],
    ["이름 없음", { department: "장비팀", contact: "010-1234-5678" }, "name"],
    ["이름이 null", { ...VALID, name: null }, "name"],
    ["이름 51자", { ...VALID, name: "가".repeat(51) }, "name"],
    ["부서 101자", { ...VALID, department: "가".repeat(101) }, "department"],
    ["연락처 101자", { ...VALID, contact: "1".repeat(101) }, "contact"],
    ["연락처가 빈 값", { ...VALID, contact: "" }, "contact"],
    [
      "연락처 형식: 가운데·끝 자리가 너무 김",
      { ...VALID, contact: "010-1010101-10101" },
      "contact",
    ],
    ["연락처 형식: 하이픈 없음", { ...VALID, contact: "01012345678" }, "contact"],
    ["연락처 형식: 문자 포함", { ...VALID, contact: "010-12ab-5678" }, "contact"],
    ["연락처 형식: 한글", { ...VALID, contact: "연락처" }, "contact"],
    ["연락처 형식: 0으로 시작하지 않음", { ...VALID, contact: "110-1234-5678" }, "contact"],
    ["연락처 형식: 숫자가 아닌 값", { ...VALID, contact: 1012345678 }, "contact"],
  ])("%s: 거부하고 행을 만들지 않는다", async (_name, body, field) => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const response = await signup(access, body).expect(400);
    expect(response.body).toMatchObject({ code: "validation-failed", instance: "/api/me" });
    expect(response.body.errors).toEqual([{ field, message: expect.any(String) }]);
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(await ctx.users.findByWalletAddress(wallet.address)).toBeNull();
  });

  test("길이 상한까지는 받는다(이름 50자, 부서 100자)", async () => {
    const { access } = await login(ctx, createTestWallet());
    await signup(access, {
      name: "가".repeat(50),
      department: "나".repeat(100),
      contact: "010-1234-5678",
    }).expect(201);
  });

  test.each(["010-1234-5678", "011-123-4567", "02-123-4567", "031-1234-5678"])(
    "연락처 형식 허용: %s",
    async (contact) => {
      const wallet = createTestWallet();
      const { access } = await login(ctx, wallet);
      await signup(access, { ...VALID, contact }).expect(201);
      expect((await ctx.users.findByWalletAddress(wallet.address))?.contact).toBe(contact);
    },
  );

  test("연락처 형식 오류 메시지에는 예시가 있고, 빈 값은 기존 필수 규칙 메시지다", async () => {
    const wrong = await signup((await login(ctx, createTestWallet())).access, {
      ...VALID,
      contact: "010-1010101-10101",
    }).expect(400);
    expect(wrong.body.errors).toEqual([
      { field: "contact", message: "하이픈을 넣은 전화번호여야 한다(예: 010-1234-5678)" },
    ]);
    const empty = await signup((await login(ctx, createTestWallet())).access, {
      ...VALID,
      contact: "   ",
    }).expect(400);
    expect(empty.body.errors).toEqual([{ field: "contact", message: "빈 값은 쓸 수 없다" }]);
  });

  test("본문의 지갑 주소·역할 같은 다른 필드는 받지 않는다", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const response = await signup(access, {
      ...VALID,
      walletAddress: createTestWallet().address,
    }).expect(400);
    expect(response.body.errors).toEqual([{ field: "walletAddress", message: expect.any(String) }]);
    expect(await ctx.users.findByWalletAddress(wallet.address)).toBeNull();
  });

  test("이미 가입한 지갑은 already-registered(409)이고 정보는 바뀌지 않는다", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    await signup(access, VALID).expect(201);
    const sessionsBefore = ctx.users.sessions(wallet.address).map((row) => ({ ...row }));

    const response = await signup(access, { ...VALID, name: "다른 이름" }).expect(409);
    expect(response.body).toMatchObject({ status: 409, code: "already-registered" });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect((await ctx.users.findByWalletAddress(wallet.address))?.name).toBe("홍길동");
    expect(ctx.users.sessions(wallet.address)).toEqual(sessionsBefore);
  });

  test("로그인하지 않으면 unauthenticated", async () => {
    const before = ctx.users.count;
    const response = await request(ctx.server)
      .post("/api/me")
      .set("Origin", ctx.config.webOrigin)
      .send(VALID)
      .expect(401);
    expect(response.body.code).toBe("unauthenticated");
    expect(ctx.users.count).toBe(before);
  });

  test("Origin이 웹 주소가 아니면 가입하지 않는다", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    const response = await request(ctx.server)
      .post("/api/me")
      .set("Origin", "http://evil.example")
      .set("Cookie", cookieHeader({ erbdi_access: access }))
      .send(VALID)
      .expect(403);
    expect(response.body.code).toBe("origin-not-allowed");
    expect(await ctx.users.findByWalletAddress(wallet.address)).toBeNull();
  });

  test("노드를 읽지 못하면 행을 만들지 않고 chain-unavailable", async () => {
    const wallet = createTestWallet();
    const { access } = await login(ctx, wallet);
    ctx.chain.unavailable = true;
    await signup(access, VALID).expect(503);
    expect(await ctx.users.findByWalletAddress(wallet.address)).toBeNull();
  });

  test("PUT·DELETE /me는 없다(수정은 PATCH, 탈퇴는 POST /me/withdraw)", async () => {
    const { access } = await login(ctx, createTestWallet());
    for (const method of ["put", "delete"] as const) {
      const agent = request(ctx.server);
      const response = await agent[method]("/api/me")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookieHeader({ erbdi_access: access }))
        .send(VALID);
      expect(response.status).toBe(404);
    }
  });
});
