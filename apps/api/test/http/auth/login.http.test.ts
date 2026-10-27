import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt, SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hashRefreshToken } from "../../../src/auth/token/token.service.ts";
import { testSession } from "../../../src/testing/fakes.ts";
import {
  cookieHeader,
  issueNonce,
  login,
  parseSetCookies,
  postLogin,
  prepareLogin,
} from "../../../src/testing/http.ts";
import {
  buildSiweMessage,
  createTestWallet,
  signLogin,
  type TestWallet,
} from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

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

/** 주소의 첫 영문자 대소문자를 뒤집어 EIP-55 체크섬을 틀리게 한다. */
const flipFirstLetterCase = (address: string) =>
  address.replace(/[a-fA-F]/, (letter) =>
    letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase(),
  );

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
      { name: "이름", department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
      testSession(),
    );
  }

  const siweContext = async () => ({
    webOrigin: ctx.config.webOrigin,
    chainId: ctx.config.chainId,
    nonce: await issueNonce(ctx),
  });

  /** 정상 메시지를 고친 뒤 그 원문에 서명한다. */
  async function signAltered(
    wallet: TestWallet,
    alter: (message: string) => string,
  ): Promise<{ message: string; signature: string }> {
    const message = alter(buildSiweMessage(wallet, await siweContext()));
    return { message, signature: await wallet.account.signMessage({ message }) };
  }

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
      expect(ctx.users.sessions(wallet.address)).toEqual([]);
    });

    test("access token에는 지갑 주소(소문자)만 있다", async () => {
      const wallet = createTestWallet();
      const { access } = await login(ctx, wallet);
      const payload = decodeJwt(access);
      expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "sub"]);
      expect(payload.sub).toBe(wallet.address);
      expect(wallet.account.address).not.toBe(wallet.address);
    });

    test("가입한 지갑: 새 세션을 만들어 refresh 쿠키도 설정하고 세션 행에는 해시만 저장한다", async () => {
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
      expect(Object.keys(payload).toSorted()).toEqual(["exp", "iat", "jti", "sid", "sub"]);
      expect(payload.sub).toBe(wallet.address);

      const stored = ctx.users.session(String(payload.sid));
      expect(stored?.walletAddress).toBe(wallet.address);
      expect(stored?.hash).toBe(hashRefreshToken(refresh));
      expect(stored?.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored?.expiresAt.getTime()).toBe((payload.exp ?? 0) * 1000);
      expect(stored?.expiresAt.getTime()).toBeGreaterThan(before + 7 * 86_400_000 - 1000);
      // 절대 만료는 로그인한 때부터 30일(REFRESH_ABSOLUTE_TTL 기본값)이다.
      expect(stored?.absoluteExpiresAt.getTime()).toBeGreaterThan(before + 30 * 86_400_000 - 1000);
      expect(stored?.absoluteExpiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 86_400_000);
    });

    test("다른 브라우저에서 다시 로그인하면 세션이 하나 더 생기고 앞 세션은 그대로다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const first = await login(ctx, wallet);
      const second = await login(ctx, wallet);

      expect(second.refresh).not.toBe(first.refresh);
      const firstSid = String(decodeJwt(first.refresh ?? "").sid);
      const secondSid = String(decodeJwt(second.refresh ?? "").sid);
      expect(firstSid).not.toBe(secondSid);
      expect(ctx.users.session(firstSid)?.hash).toBe(hashRefreshToken(first.refresh ?? ""));
      expect(ctx.users.session(secondSid)?.hash).toBe(hashRefreshToken(second.refresh ?? ""));
    });

    test("같은 브라우저에서 다시 로그인하면(refresh 쿠키가 실림) 그 브라우저의 이전 세션을 끝낸다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const other = await login(ctx, wallet);
      const first = await login(ctx, wallet);
      const response = await postLogin(ctx, await prepareLogin(ctx, wallet))
        .set("Cookie", cookieHeader({ erbdi_refresh: first.refresh ?? "" }))
        .expect(200);
      const next = parseSetCookies(response).erbdi_refresh?.value ?? "";

      expect(ctx.users.session(String(decodeJwt(first.refresh ?? "").sid))).toBeUndefined();
      expect(ctx.users.session(String(decodeJwt(next).sid))).toBeDefined();
      // 다른 브라우저의 세션은 그대로다.
      expect(ctx.users.session(String(decodeJwt(other.refresh ?? "").sid))).toBeDefined();
    });

    test("다른 지갑의 진짜 refresh 쿠키가 남은 브라우저에서 로그인하면 그 세션(sub가 주인)을 끝낸다", async () => {
      const previous = createTestWallet();
      await register(previous);
      const left = await login(ctx, previous);
      const kept = await login(ctx, previous);
      const wallet = createTestWallet();
      await register(wallet);

      const response = await postLogin(ctx, await prepareLogin(ctx, wallet))
        .set("Cookie", cookieHeader({ erbdi_refresh: left.refresh ?? "" }))
        .expect(200);
      const next = parseSetCookies(response).erbdi_refresh?.value ?? "";

      // 쿠키의 sub(앞 지갑)가 그 세션의 주인이므로 이 브라우저의 앞 세션은 지운다. 쿠키는 새 지갑 것으로 바뀐다.
      expect(ctx.users.session(String(decodeJwt(left.refresh ?? "").sid))).toBeUndefined();
      expect(decodeJwt(next).sub).toBe(wallet.address);
      expect(ctx.users.session(String(decodeJwt(next).sid))?.walletAddress).toBe(wallet.address);
      // 앞 지갑의 다른 브라우저 세션은 그대로다.
      expect(ctx.users.session(String(decodeJwt(kept.refresh ?? "").sid))).toBeDefined();
    });

    test("sub와 sid의 주인이 다른 refresh를 실어 로그인해도 남의 세션은 남는다", async () => {
      const owner = createTestWallet();
      await register(owner);
      const ownerSession = await login(ctx, owner);
      const ownerSid = String(decodeJwt(ownerSession.refresh ?? "").sid);
      const wallet = createTestWallet();
      await register(wallet);

      await postLogin(ctx, await prepareLogin(ctx, wallet))
        .set(
          "Cookie",
          cookieHeader({ erbdi_refresh: await mixedRefresh(ctx, wallet.address, ownerSid) }),
        )
        .expect(200);
      expect(ctx.users.session(ownerSid)?.walletAddress).toBe(owner.address);
    });

    test("로그인 서명이 틀리면 실린 refresh의 세션을 끝내지 않는다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const first = await login(ctx, wallet);
      const { message } = await prepareLogin(ctx, wallet);
      const signature = await createTestWallet().account.signMessage({ message });
      await postLogin(ctx, { message, signature })
        .set("Cookie", cookieHeader({ erbdi_refresh: first.refresh ?? "" }))
        .expect(401);
      expect(ctx.users.session(String(decodeJwt(first.refresh ?? "").sid))).toBeDefined();
    });

    test("로그인하면 그 사용자의 만료된 세션을 정리한다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const idle = await login(ctx, wallet);
      const absolute = await login(ctx, wallet);
      const live = await login(ctx, wallet);
      const idleRow = ctx.users.session(String(decodeJwt(idle.refresh ?? "").sid));
      const absoluteRow = ctx.users.session(String(decodeJwt(absolute.refresh ?? "").sid));
      if (idleRow === undefined || absoluteRow === undefined) {
        throw new Error("세션이 없다");
      }
      idleRow.expiresAt = new Date(Date.now() - 1000);
      absoluteRow.absoluteExpiresAt = new Date(Date.now() - 1000);

      await login(ctx, wallet);
      expect(ctx.users.session(idleRow.id)).toBeUndefined();
      expect(ctx.users.session(absoluteRow.id)).toBeUndefined();
      expect(ctx.users.session(String(decodeJwt(live.refresh ?? "").sid))).toBeDefined();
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

  // 서버는 EIP-4361의 ABNF 전체를 검사하지 않는다(명세 설명 "서버가 검증하지 않는 것").
  // 검증을 넓히거나 좁히면 이 테스트와 명세 설명을 함께 고친다.
  describe("받아들이는 범위", () => {
    test("주소가 소문자인 메시지도 통과하고, 토큰·저장·응답의 주소는 소문자다", async () => {
      const wallet = createTestWallet();
      await register(wallet);
      const body = await signAltered(wallet, (message) =>
        message.replace(wallet.account.address, wallet.address),
      );
      expect(body.message).toContain(`\n${wallet.address}\n`);
      expect(body.message).not.toContain(wallet.account.address);

      const response = await postLogin(ctx, body).expect(200);
      expect(response.body).toEqual({ address: wallet.address, registered: true });
      expect(response.body.address).toMatch(/^0x[0-9a-f]{40}$/);

      const cookies = parseSetCookies(response);
      expect(decodeJwt(cookies.erbdi_access?.value ?? "").sub).toBe(wallet.address);
      const refresh = cookies.erbdi_refresh?.value ?? "";
      expect(decodeJwt(refresh).sub).toBe(wallet.address);
      // 소문자 주소로 저장한 사용자의 세션 행에 refresh 해시가 들어간다.
      expect(ctx.users.session(String(decodeJwt(refresh).sid))?.walletAddress).toBe(wallet.address);
      expect(ctx.users.session(String(decodeJwt(refresh).sid))?.hash).toBe(
        hashRefreshToken(refresh),
      );
    });

    test.each([
      ["주소가 모두 대문자", (address: string) => `0x${address.slice(2).toUpperCase()}`],
      ["주소의 EIP-55 체크섬이 틀림", flipFirstLetterCase],
    ])("%s: 통과하고 응답 주소는 소문자다", async (_name, rewrite) => {
      const wallet = createTestWallet();
      const body = await signAltered(wallet, (message) =>
        message.replace(wallet.account.address, rewrite(wallet.account.address)),
      );
      const response = await postLogin(ctx, body).expect(200);
      expect(response.body).toEqual({ address: wallet.address, registered: false });
    });

    test.each([
      ["statement에 ASCII가 아닌 문자", (m: string) => m.replace("\n\n\n", "\n\nERBDI 로그인\n\n")],
      [
        "statement 자리에 정의되지 않은 줄",
        (m: string) => m.replace("\n\n\n", "\n\n\n줄 1\n줄 2\n"),
      ],
      ["메시지 끝에 정의되지 않은 줄", (m: string) => `${m}\n정의되지 않은 줄`],
      [
        "Request ID·Resources 값이 형식에 맞지 않음",
        (m: string) => `${m}\nRequest ID: 요청 1\nResources:\n- URI 아님`,
      ],
      ["URI에 허용되지 않는 문자", (m: string) => m.replace(/^URI: (.+)$/m, "URI: $1/a b<>")],
      ["Issued At이 먼 미래", (m: string) => m.replace(/^Issued At: \d{4}/m, "Issued At: 2099")],
    ])("%s: 통과한다", async (_name, alter) => {
      const wallet = createTestWallet();
      const body = await signAltered(wallet, alter);
      const response = await postLogin(ctx, body).expect(200);
      expect(response.body).toEqual({ address: wallet.address, registered: false });
    });

    test.each([
      ["줄바꿈이 CRLF", (m: string) => m.replaceAll("\n", "\r\n")],
      ["Version이 1이 아님", (m: string) => m.replace("Version: 1", "Version: 2")],
      ["주소가 16진수 40자가 아님", (m: string) => m.replace(/^0x.{4}/m, "0x")],
      ["Issued At에 시간대가 없음", (m: string) => m.replace(/^(Issued At: .+)Z$/m, "$1")],
      ["Issued At이 날짜뿐", (m: string) => m.replace(/^(Issued At: [^T]+)T.+$/m, "$1")],
      ["Expiration Time이 날짜·시각이 아님", (m: string) => `${m}\nExpiration Time: tomorrow`],
    ])("%s: siwe-message-invalid", async (_name, alter) => {
      const body = await signAltered(createTestWallet(), alter);
      await expectProblem(body, 400, "siwe-message-invalid");
    });

    test("필수 항목을 읽지 못해 거부한 요청의 nonce는 지워지지 않는다", async () => {
      const wallet = createTestWallet();
      const context = await siweContext();
      const message = buildSiweMessage(wallet, context).replace("Version: 1", "Version: 2");
      const signature = await wallet.account.signMessage({ message });
      await expectProblem({ message, signature }, 400, "siwe-message-invalid");
      await postLogin(ctx, await signLogin(wallet, context)).expect(200);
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
