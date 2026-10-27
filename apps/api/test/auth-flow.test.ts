// 3단계 완료 조건(API 담당)을 실제 PostgreSQL·Hardhat 노드에 붙은 앱으로 확인한다.
// 앱을 실제 HTTP 포트에 띄우고 fetch로 부른다. Hardhat 기본 계정으로 로그인 메시지에 서명한다
// (메시지 서명은 트랜잭션이 아니다). 전제: npm run db:migrate, npm run node, npm run contract:deploy
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { decodeJwt } from "jose";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { createAppModule } from "../src/app/app.module.ts";
import { configureApp } from "../src/app/app.setup.ts";
import { hashRefreshToken } from "../src/auth/token/token.service.ts";
import type { AppConfig } from "../src/config/config.ts";
import { ApiClient } from "./api-client.ts";
import { deleteUsers, hardhatAccount, loadTestConfig, sessionRows } from "./support.ts";

const SIGNUP = { name: "시험 사용자", department: "시험 부서", contact: "010-0000-0000" };

/** refresh 쿠키 값이 가리키는 세션 식별자(sid) */
function sessionIdOf(refresh: string | undefined): string {
  return String(decodeJwt(refresh ?? "").sid);
}

describe("로그인·가입·토큰 흐름 (PostgreSQL + Hardhat 노드)", () => {
  const config: AppConfig = loadTestConfig();
  const admin = hardhatAccount(1);
  const renter = hardhatAccount(3);
  const wallets = [admin, renter];

  let app: NestExpressApplication;
  let baseUrl: string;
  let pool: Pool;

  const client = () => new ApiClient(baseUrl, config);

  /** 세션 행 하나(없으면 undefined) */
  async function storedSession(address: string, refresh: string | undefined) {
    return (await sessionRows(pool, address)).find((row) => row.id === sessionIdOf(refresh));
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: config.databaseUrl });
    const existing = await pool.query(
      "SELECT wallet_address FROM users WHERE wallet_address = ANY($1)",
      [wallets.map((wallet) => wallet.address)],
    );
    if (existing.rowCount !== 0) {
      // 개발 중에 가입해 둔 계정을 시험이 지우지 않게 멈춘다.
      throw new Error("Hardhat 1번·3번 계정이 이미 users에 있다. 지운 뒤 다시 실행한다.");
    }
    app = await NestFactory.create<NestExpressApplication>(createAppModule(config), {
      logger: false,
    });
    configureApp(app);
    await app.listen(0, "127.0.0.1");
    const address: AddressInfo | string | null = app.getHttpServer().address();
    if (address === null || typeof address === "string") {
      throw new Error("포트를 열지 못했다");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await deleteUsers(
      pool,
      wallets.map((wallet) => wallet.address),
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  test("로그인 → 미가입이면 가입 → refresh 쿠키 설정", async () => {
    const api = client();
    const loggedIn = await api.login(renter);
    expect(loggedIn.status).toBe(200);
    expect(loggedIn.body).toEqual({ address: renter.address, registered: false });
    expect(api.cookies.erbdi_access).toBeDefined();
    expect(api.cookies.erbdi_refresh).toBeUndefined();
    expect(await sessionRows(pool, renter.address)).toEqual([]);

    const signedUp = await api.post("/api/me", SIGNUP);
    expect(signedUp.status).toBe(201);
    expect(signedUp.body).toEqual({
      address: renter.address,
      registered: true,
      isAdmin: false,
      user: SIGNUP,
    });
    expect(signedUp.setCookies.erbdi_refresh).toMatch(
      /; Max-Age=604800; Path=\/api\/auth; Expires=[^;]+; HttpOnly; Secure; SameSite=Strict$/,
    );

    // DB에는 소문자 주소와 refresh의 SHA-256 해시만 있다.
    const { rows } = await pool.query(
      "SELECT name, department, contact, wallet_address FROM users WHERE wallet_address = $1",
      [renter.address],
    );
    expect(rows).toEqual([{ ...SIGNUP, wallet_address: renter.address }]);
    const sessions = await sessionRows(pool, renter.address);
    expect(sessions.map((row) => row.id)).toEqual([sessionIdOf(api.cookies.erbdi_refresh)]);
    expect(sessions[0]?.hash).toBe(hashRefreshToken(api.cookies.erbdi_refresh ?? ""));
    expect(sessions[0]?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(sessions[0]?.absoluteExpiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    // 다른 브라우저에서 다시 로그인하면 가입한 사용자로 refresh까지 받고 세션이 하나 더 생긴다.
    const again = client();
    expect((await again.login(renter)).body).toEqual({ address: renter.address, registered: true });
    expect(again.cookies.erbdi_refresh).toBeDefined();
    expect(await sessionRows(pool, renter.address)).toHaveLength(2);
  });

  test("주소를 소문자로 적은 로그인 메시지도 통과하고 users에는 소문자 주소로 가입된다", async () => {
    // 서버는 주소의 EIP-55 대소문자를 검사하지 않는다(명세 설명 "서버가 검증하지 않는 것").
    const api = client();
    const signed = await api.signLogin(renter);
    const message = signed.message.replace(renter.account.address, renter.address);
    expect(message).not.toBe(signed.message);
    const signature = await renter.account.signMessage({ message });

    const loggedIn = await api.post("/api/auth/login", { message, signature });
    expect(loggedIn.status).toBe(200);
    expect(loggedIn.body).toEqual({ address: renter.address, registered: false });

    const signedUp = await api.post("/api/me", SIGNUP);
    expect(signedUp.status).toBe(201);
    expect(signedUp.body).toMatchObject({ address: renter.address, registered: true });
    const { rows } = await pool.query(
      "SELECT wallet_address FROM users WHERE lower(wallet_address) = $1",
      [renter.address],
    );
    expect(rows).toEqual([{ wallet_address: renter.address }]);
  });

  test("로그인 쿠키 속성: HttpOnly, Secure, SameSite=Strict, Path, Max-Age", async () => {
    const api = client();
    await api.login(admin);
    await api.post("/api/me", SIGNUP);
    const relogin = await client().login(admin);
    expect(relogin.setCookies.erbdi_access).toMatch(
      /; Max-Age=900; Path=\/api; Expires=[^;]+; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect(relogin.setCookies.erbdi_refresh).toMatch(
      /; Max-Age=604800; Path=\/api\/auth; Expires=[^;]+; HttpOnly; Secure; SameSite=Strict$/,
    );
  });

  test("GET /me: 1번 계정은 관리자, 3번 계정은 아님 (컨트랙트 isAdmin)", async () => {
    const adminApi = client();
    await adminApi.login(admin);
    const adminMe = await adminApi.get("/api/me");
    expect(adminMe.status).toBe(200);
    expect(adminMe.body).toMatchObject({ address: admin.address, isAdmin: true });

    const renterApi = client();
    await renterApi.login(renter);
    const renterMe = await renterApi.get("/api/me");
    expect(renterMe.body).toMatchObject({ address: renter.address, isAdmin: false });
  });

  test("갱신은 refresh를 회전하고, 이전 refresh 재사용은 그 세션을 지운다(다시 로그인)", async () => {
    const api = client();
    await api.login(renter);
    await api.post("/api/me", SIGNUP);
    const first = api.cookies.erbdi_refresh ?? "";

    const refreshed = await api.post("/api/auth/refresh");
    expect(refreshed.status).toBe(204);
    const second = api.cookies.erbdi_refresh ?? "";
    expect(second).not.toBe(first);
    expect(sessionIdOf(second)).toBe(sessionIdOf(first));
    expect((await storedSession(renter.address, second))?.hash).toBe(hashRefreshToken(second));
    expect((await api.get("/api/me")).status).toBe(200);

    // 이전 refresh를 다시 쓴다(탈취된 토큰의 재사용).
    const attacker = client();
    attacker.cookies.erbdi_refresh = first;
    const reused = await attacker.post("/api/auth/refresh");
    expect(reused.status).toBe(401);
    expect(reused.body).toMatchObject({ code: "refresh-token-invalid" });
    expect(await sessionRows(pool, renter.address)).toEqual([]);

    // 정상 사용자의 새 refresh도 더는 쓸 수 없고 쿠키가 지워진다.
    const afterReuse = await api.post("/api/auth/refresh");
    expect(afterReuse.status).toBe(401);
    expect(api.cookies.erbdi_refresh).toBeUndefined();
    expect(api.cookies.erbdi_access).toBeUndefined();

    // 다시 로그인하면 된다.
    await api.login(renter);
    expect((await api.post("/api/auth/refresh")).status).toBe(204);
  });

  test("같은 refresh로 동시에 갱신하면 한 번만 성공한다(UPDATE … WHERE)", async () => {
    const api = client();
    await api.login(renter);
    await api.post("/api/me", SIGNUP);
    const refresh = api.cookies.erbdi_refresh ?? "";

    const tabs = [client(), client()];
    for (const tab of tabs) {
      tab.cookies.erbdi_refresh = refresh;
    }
    const results = await Promise.all(tabs.map((tab) => tab.post("/api/auth/refresh")));
    expect(results.map((result) => result.status).toSorted((a, b) => a - b)).toEqual([204, 401]);
  });

  test("로그아웃은 그 세션을 지우고 쿠키를 지운다", async () => {
    const api = client();
    await api.login(renter);
    await api.post("/api/me", SIGNUP);
    const refresh = api.cookies.erbdi_refresh ?? "";

    const loggedOut = await api.post("/api/auth/logout");
    expect(loggedOut.status).toBe(204);
    expect(api.cookies).toEqual({});
    expect(await sessionRows(pool, renter.address)).toEqual([]);
    expect((await api.get("/api/me")).status).toBe(401);

    const stale = client();
    stale.cookies.erbdi_refresh = refresh;
    expect((await stale.post("/api/auth/refresh")).status).toBe(401);
  });

  test("잘못된 서명·재사용 nonce는 거부한다", async () => {
    const api = client();
    const signed = await api.signLogin(renter);
    const wrongSignature = await admin.account.signMessage({ message: signed.message });
    const forged = await api.post("/api/auth/login", {
      message: signed.message,
      signature: wrongSignature,
    });
    expect(forged.status).toBe(401);
    expect(forged.body).toMatchObject({ code: "signature-invalid" });
    expect(api.cookies).toEqual({});

    const valid = await api.signLogin(renter);
    expect((await api.post("/api/auth/login", valid)).status).toBe(200);
    const replay = await client().post("/api/auth/login", valid);
    expect(replay.status).toBe(401);
    expect(replay.body).toMatchObject({ code: "nonce-invalid" });
  });

  test("Origin이 다른 상태 변경 요청은 거부한다", async () => {
    const api = client();
    await api.login(renter);
    const rejected = await api.post("/api/me", SIGNUP, { origin: "http://evil.example" });
    expect(rejected.status).toBe(403);
    expect(rejected.contentType).toContain("application/problem+json");
    expect(rejected.body).toMatchObject({ code: "origin-not-allowed" });
    expect(await sessionRows(pool, renter.address)).toEqual([]);
  });

  test("가입 값의 빈 값·공백만 값은 거부한다", async () => {
    const api = client();
    await api.login(renter);
    for (const name of ["", "   ", "\t\n"]) {
      const rejected = await api.post("/api/me", { ...SIGNUP, name });
      expect(rejected.status).toBe(400);
      expect(rejected.body).toMatchObject({
        code: "validation-failed",
        errors: [{ field: "name" }],
      });
    }
    expect(await sessionRows(pool, renter.address)).toEqual([]);
  });

  /** 가입한 뒤 브라우저 2개(A: 가입한 브라우저, B: 새로 로그인한 브라우저)를 돌려준다. */
  async function twoBrowsers() {
    const browserA = client();
    await browserA.login(renter);
    expect((await browserA.post("/api/me", SIGNUP)).status).toBe(201);
    const browserB = client();
    await browserB.login(renter);
    expect(sessionIdOf(browserA.cookies.erbdi_refresh)).not.toBe(
      sessionIdOf(browserB.cookies.erbdi_refresh),
    );
    return { browserA, browserB };
  }

  describe("여러 브라우저·기기 동시 로그인 (2026-10-23 결정, user_session)", () => {
    test("두 브라우저가 각자 갱신에 성공한다", async () => {
      const { browserA, browserB } = await twoBrowsers();
      for (let round = 0; round < 2; round += 1) {
        expect((await browserA.post("/api/auth/refresh")).status).toBe(204);
        expect((await browserB.post("/api/auth/refresh")).status).toBe(204);
      }
      const rows = await sessionRows(pool, renter.address);
      expect(rows.map((row) => row.hash).toSorted()).toEqual(
        [
          hashRefreshToken(browserA.cookies.erbdi_refresh ?? ""),
          hashRefreshToken(browserB.cookies.erbdi_refresh ?? ""),
        ].toSorted(),
      );
      expect((await browserA.get("/api/me")).status).toBe(200);
      expect((await browserB.get("/api/me")).status).toBe(200);
    });

    test("한쪽의 재사용 감지는 그쪽 세션만 끊는다", async () => {
      const { browserA, browserB } = await twoBrowsers();
      const stolen = browserA.cookies.erbdi_refresh ?? "";
      expect((await browserA.post("/api/auth/refresh")).status).toBe(204);

      const attacker = client();
      attacker.cookies.erbdi_refresh = stolen;
      expect((await attacker.post("/api/auth/refresh")).status).toBe(401);
      expect((await browserA.post("/api/auth/refresh")).status).toBe(401);

      expect((await browserB.post("/api/auth/refresh")).status).toBe(204);
      expect((await sessionRows(pool, renter.address)).map((row) => row.id)).toEqual([
        sessionIdOf(browserB.cookies.erbdi_refresh),
      ]);
    });

    test("한쪽 로그아웃은 다른 쪽 세션을 유지한다", async () => {
      const { browserA, browserB } = await twoBrowsers();
      expect((await browserA.post("/api/auth/logout")).status).toBe(204);
      expect(await storedSession(renter.address, browserB.cookies.erbdi_refresh)).toBeDefined();
      expect((await browserB.post("/api/auth/refresh")).status).toBe(204);
      expect((await browserB.get("/api/me")).status).toBe(200);
    });

    test("탈퇴하면 모든 세션을 지우고, 같은 지갑으로 다시 로그인하면 복구와 함께 새 세션을 만든다", async () => {
      const { browserA, browserB } = await twoBrowsers();
      expect((await browserA.post("/api/me/withdraw")).status).toBe(204);
      expect(await sessionRows(pool, renter.address)).toEqual([]);
      expect((await browserB.post("/api/auth/refresh")).status).toBe(401);

      const restored = client();
      expect((await restored.login(renter)).body).toEqual({
        address: renter.address,
        registered: true,
      });
      expect((await sessionRows(pool, renter.address)).map((row) => row.id)).toEqual([
        sessionIdOf(restored.cookies.erbdi_refresh),
      ]);
      expect((await restored.post("/api/auth/refresh")).status).toBe(204);
    });
  });

  test("같은 지갑으로 두 번 가입할 수 없다(DB 고유 제약)", async () => {
    const api = client();
    await api.login(renter);
    expect((await api.post("/api/me", SIGNUP)).status).toBe(201);
    const second = await api.post("/api/me", { ...SIGNUP, name: "다른 이름" });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: "already-registered" });
  });
});
