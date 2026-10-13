import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { issueNonce, login, parseSetCookies, postLogin, prepareLogin } from "../testing/http.ts";
import { createTestWallet, signLogin, type TestWallet } from "../testing/siwe.ts";
import { createTestApp, type TestApp } from "../testing/test-app.ts";
import { hashRefreshToken } from "./token.service.ts";

describe("POST /api/auth/login", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function register(wallet: TestWallet): Promise<void> {
    await ctx.users.create(
      { name: "이름", department: "부서", contact: "연락처", walletAddress: wallet.address },
      { hash: "0".repeat(64), expiresAt: new Date(Date.now() + 60_000) },
    );
  }

  const siweContext = async () => ({
    webOrigin: ctx.config.webOrigin,
    chainId: ctx.config.chainId,
    nonce: await issueNonce(ctx),
  });

  async function expectProblem(body: object, status: number, code: string): Promise<void> {
    const response = await postLogin(ctx, body).expect(status);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.body).toMatchObject({ status, code, instance: "/api/auth/login" });
    expect(response.headers["set-cookie"]).toBeUndefined();
  }

  async function expectRejected(
    overrides: Parameters<typeof signLogin>[2],
    code: string,
  ): Promise<void> {
    const body = await signLogin(createTestWallet(), await siweContext(), overrides);
    const response = await postLogin(ctx, body).expect(400);
    expect(response.body).toMatchObject({ status: 400, code });
    expect(response.headers["set-cookie"]).toBeUndefined();
  }

  describe("성공", () => {
    test("가입 전 지갑: access 쿠키만 설정하고 registered는 false", async () => {
      const wallet = createTestWallet();
      const response = await postLogin(ctx, await prepareLogin(ctx, wallet)).expect(200);

      expect(response.body).toEqual({ address: wallet.address, registered: false });
      expect(response.headers["cache-control"]).toBe("no-store");

      const cookies = parseSetCookies(response);
      expect(Object.keys(cookies).toSorted()).toEqual(["erbdi_access", "erbdi_refresh"]);
      expect(cookies.erbdi_access?.attributes).toEqual({
        "max-age": "900",
        path: "/api",
        expires: expect.any(String),
        httponly: true,
        secure: true,
        samesite: "Strict",
      });
      // 가입 전에는 refresh를 발급하지 않고, 남아 있을 수 있는 쿠키를 지운다.
      expect(cookies.erbdi_refresh?.value).toBe("");
      expect(cookies.erbdi_refresh?.attributes).toMatchObject({
        path: "/api/auth",
        expires: "Thu, 01 Jan 1970 00:00:00 GMT",
      });
      expect(ctx.users.storedRefresh(wallet.address)).toBeUndefined();
    });

    test("access token에는 지갑 주소(소문자)만 있다", async () => {
      const wallet = createTestWallet();
      const { access } = await login(ctx, wallet);
      const payload = decodeJwt(access);
      expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "sub"]);
      expect(payload.sub).toBe(wallet.address);
      expect(wallet.account.address).not.toBe(wallet.address);
    });

    test("가입한 지갑: refresh 쿠키도 설정하고 users에는 해시만 저장한다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const before = Date.now();
      const response = await postLogin(ctx, await prepareLogin(ctx, wallet)).expect(200);

      expect(response.body).toEqual({ address: wallet.address, registered: true });
      const cookies = parseSetCookies(response);
      expect(cookies.erbdi_access?.attributes).toMatchObject({ path: "/api", "max-age": "900" });
      expect(cookies.erbdi_refresh?.attributes).toEqual({
        "max-age": "604800",
        path: "/api/auth",
        expires: expect.any(String),
        httponly: true,
        secure: true,
        samesite: "Strict",
      });

      const refresh = cookies.erbdi_refresh?.value ?? "";
      const payload = decodeJwt(refresh);
      expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "jti", "sub"]);
      expect(payload.sub).toBe(wallet.address);

      const stored = ctx.users.storedRefresh(wallet.address);
      expect(stored?.hash).toBe(hashRefreshToken(refresh));
      expect(stored?.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored?.expiresAt.getTime()).toBe((payload.exp ?? 0) * 1000);
      expect(stored?.expiresAt.getTime()).toBeGreaterThan(before + 7 * 86_400_000 - 1000);
    });

    test("다시 로그인하면 이전 refresh를 덮어쓴다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const first = await login(ctx, wallet);
      const second = await login(ctx, wallet);

      expect(second.refresh).not.toBe(first.refresh);
      expect(ctx.users.storedRefresh(wallet.address)?.hash).toBe(
        hashRefreshToken(second.refresh ?? ""),
      );
    });
  });

  describe("서명·nonce 실패", () => {
    test("다른 지갑이 서명하면 signature-invalid", async () => {
      const wallet = createTestWallet();
      const other = createTestWallet();
      const { message } = await prepareLogin(ctx, wallet);
      const signature = await other.account.signMessage({ message });
      await expectProblem({ message, signature }, 401, "signature-invalid");
    });

    test("서명한 뒤 메시지를 바꾸면 signature-invalid", async () => {
      const wallet = createTestWallet();
      const victim = createTestWallet();
      const signed = await prepareLogin(ctx, wallet);
      const message = signed.message.replace(wallet.account.address, victim.account.address);
      await expectProblem({ message, signature: signed.signature }, 401, "signature-invalid");
    });

    test("형식만 맞는 가짜 서명은 signature-invalid", async () => {
      const { message } = await prepareLogin(ctx, createTestWallet());
      const signature = `0x${"11".repeat(65)}`;
      await expectProblem({ message, signature }, 401, "signature-invalid");
    });

    test("이미 쓴 nonce로 다시 로그인하면 nonce-invalid", async () => {
      const body = await prepareLogin(ctx, createTestWallet());
      await postLogin(ctx, body).expect(200);
      await expectProblem(body, 401, "nonce-invalid");
    });

    test("서명 검증에 실패한 nonce도 다시 쓸 수 없다", async () => {
      const wallet = createTestWallet();
      const signed = await prepareLogin(ctx, wallet);
      const wrong = await createTestWallet().account.signMessage({ message: signed.message });
      await expectProblem({ message: signed.message, signature: wrong }, 401, "signature-invalid");
      await expectProblem(signed, 401, "nonce-invalid");
    });

    test("발급하지 않은 nonce는 nonce-invalid", async () => {
      const body = await signLogin(createTestWallet(), {
        ...(await siweContext()),
        nonce: "neverissued1234567890",
      });
      await expectProblem(body, 401, "nonce-invalid");
    });

    test("만료된 nonce는 nonce-invalid", async () => {
      const short = await createTestApp({ config: { nonceTtlMs: 30 } });
      try {
        const body = await prepareLogin(short, createTestWallet());
        await sleep(60);
        const response = await postLogin(short, body).expect(401);
        expect(response.body.code).toBe("nonce-invalid");
        expect(response.headers["set-cookie"]).toBeUndefined();
      } finally {
        await short.app.close();
      }
    });

    test("다른 API 프로세스가 발급한 nonce는 통하지 않는다(메모리 보관)", async () => {
      const other = await createTestApp();
      try {
        const body = await prepareLogin(other, createTestWallet());
        await expectProblem(body, 401, "nonce-invalid");
      } finally {
        await other.app.close();
      }
    });
  });

  describe("메시지 내용 실패", () => {
    test("체인 ID가 31337이 아니면 siwe-chain-mismatch", async () => {
      await expectRejected({ chainId: 1 }, "siwe-chain-mismatch");
    });

    test("도메인이 웹 주소와 다르면 siwe-domain-mismatch", async () => {
      await expectRejected({ domain: "evil.example" }, "siwe-domain-mismatch");
      await expectRejected({ domain: "localhost:5174" }, "siwe-domain-mismatch");
    });

    test("URI의 출처가 웹 주소와 다르면 siwe-domain-mismatch", async () => {
      await expectRejected({ uri: "http://evil.example/login" }, "siwe-domain-mismatch");
    });

    test("스킴이 웹 주소와 다르면 siwe-domain-mismatch", async () => {
      await expectRejected({ scheme: "https" }, "siwe-domain-mismatch");
    });

    test("URI에 경로가 있어도 출처가 같으면 통과한다", async () => {
      const body = await signLogin(createTestWallet(), await siweContext(), {
        uri: `${ctx.config.webOrigin}/login`,
        scheme: "http",
        statement: "ERBDI 로그인",
      });
      await postLogin(ctx, body).expect(200);
    });

    test("Expiration Time이 지났으면 siwe-message-invalid", async () => {
      await expectRejected({ expirationTime: new Date(Date.now() - 1000) }, "siwe-message-invalid");
    });

    test("Not Before가 아직이면 siwe-message-invalid", async () => {
      await expectRejected({ notBefore: new Date(Date.now() + 60_000) }, "siwe-message-invalid");
    });

    test("EIP-4361 형식이 아닌 메시지는 siwe-message-invalid", async () => {
      const wallet = createTestWallet();
      const message = "로그인합니다";
      const signature = await wallet.account.signMessage({ message });
      const response = await postLogin(ctx, { message, signature }).expect(400);
      expect(response.body.code).toBe("siwe-message-invalid");
    });

    test("내용이 틀린 메시지에 쓴 nonce도 다시 쓸 수 없다", async () => {
      const wallet = createTestWallet();
      const context = await siweContext();
      await postLogin(ctx, await signLogin(wallet, context, { chainId: 1 })).expect(400);
      const response = await postLogin(ctx, await signLogin(wallet, context)).expect(401);
      expect(response.body.code).toBe("nonce-invalid");
    });
  });

  describe("요청 형식", () => {
    test.each([
      ["본문 없음", {}, ["message", "signature"]],
      ["메시지가 빈 값", { message: "", signature: `0x${"ab".repeat(65)}` }, ["message"]],
      ["서명이 16진수가 아님", { message: "m", signature: "서명" }, ["signature"]],
      ["서명 길이가 다름", { message: "m", signature: "0xabcd" }, ["signature"]],
      [
        "메시지가 너무 김",
        { message: "a".repeat(2001), signature: `0x${"ab".repeat(65)}` },
        ["message"],
      ],
    ])("%s: validation-failed", async (_name, body, fields) => {
      const response = await postLogin(ctx, body).expect(400);
      expect(response.body.code).toBe("validation-failed");
      expect(response.body.errors.map((error: { field: string }) => error.field)).toEqual(fields);
    });

    test("Origin이 웹 주소가 아니면 거부한다", async () => {
      const body = await prepareLogin(ctx, createTestWallet());
      const response = await request(ctx.server)
        .post("/api/auth/login")
        .set("Origin", "http://evil.example")
        .send(body)
        .expect(403);
      expect(response.body.code).toBe("origin-not-allowed");
      expect(response.headers["set-cookie"]).toBeUndefined();
    });
  });
});
