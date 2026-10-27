// 가입 정보 수정(PATCH /me), 회원 탈퇴(POST /me/withdraw), 탈퇴 계정 복구(같은 지갑으로 로그인).
// 2026-10-22 사용자 결정: 탈퇴는 계정 비활성화(is_user = false), 신청·배지 이력은 그대로 둔다.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login, parseSetCookies } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

const VALID = { name: "홍길동", department: "장비팀", contact: "010-1234-5678" };

describe("가입 정보 수정·회원 탈퇴", () => {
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

  /** 가입을 마친 사용자를 만들고 로그인한 쿠키 값을 돌려준다. */
  async function registered(): Promise<{
    wallet: TestWallet;
    access: string;
    refresh: string | undefined;
  }> {
    const wallet = createTestWallet();
    await ctx.users.create({ ...VALID, walletAddress: wallet.address }, testSession());
    const session = await login(ctx, wallet);
    return { wallet, ...session };
  }

  /** 가입하지 않은 지갑으로 로그인한 access(가입 전 사용자) */
  async function unregistered(): Promise<{ access: string }> {
    const session = await login(ctx, createTestWallet());
    return { access: session.access };
  }

  const patchMe = (access: string, body: object) =>
    request(ctx.server)
      .patch("/api/me")
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_access: access }))
      .send(body);

  const withdraw = (access: string) =>
    request(ctx.server)
      .post("/api/me/withdraw")
      .set("Origin", ctx.config.webOrigin)
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  const getMe = (access: string) =>
    request(ctx.server)
      .get("/api/me")
      .set("Cookie", cookieHeader({ erbdi_access: access }));

  describe("PATCH /api/me (정보 수정)", () => {
    test("가입 전이면 not-registered(403)", async () => {
      const { access } = await unregistered();
      const response = await patchMe(access, VALID).expect(403);
      expect(response.body).toMatchObject({ code: "not-registered", instance: "/api/me" });
    });

    test("이름·부서·연락처를 바꾸고 지갑 주소는 그대로다(앞뒤 공백은 없앤다)", async () => {
      const { wallet, access } = await registered();
      const response = await patchMe(access, {
        name: "  김철수  ",
        department: "기획팀",
        contact: "010-0000-0000",
      }).expect(200);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        name: "김철수",
        department: "기획팀",
        contact: "010-0000-0000",
      });
      const stored = await ctx.users.findByWalletAddress(wallet.address);
      expect(stored).toMatchObject({
        walletAddress: wallet.address,
        name: "김철수",
        department: "기획팀",
        contact: "010-0000-0000",
        isUser: true,
      });
      const me = await getMe(access).expect(200);
      expect(me.body.user).toEqual({
        name: "김철수",
        department: "기획팀",
        contact: "010-0000-0000",
      });
    });

    test("빈 값이나 공백만 있는 값이면 validation-failed(400)", async () => {
      const { access } = await registered();
      const response = await patchMe(access, { ...VALID, name: "   " }).expect(400);
      expect(response.body).toMatchObject({ code: "validation-failed" });
      expect(response.body.errors).toEqual([expect.objectContaining({ field: "name" })]);
    });

    test.each(["010-1010101-10101", "01012345678", "010-12ab-5678", "연락처"])(
      "연락처 형식이 틀리면(%s) validation-failed(400)이고 값은 그대로다",
      async (contact) => {
        const { wallet, access } = await registered();
        const response = await patchMe(access, { ...VALID, contact }).expect(400);
        expect(response.body).toMatchObject({ code: "validation-failed", instance: "/api/me" });
        expect(response.body.errors).toEqual([
          { field: "contact", message: "하이픈을 넣은 전화번호여야 한다(예: 010-1234-5678)" },
        ]);
        expect((await ctx.users.findByWalletAddress(wallet.address))?.contact).toBe(VALID.contact);
      },
    );

    test("연락처가 공백만이면 기존 필수 규칙으로 거부한다", async () => {
      const { access } = await registered();
      const response = await patchMe(access, { ...VALID, contact: " 	 " }).expect(400);
      expect(response.body.errors).toEqual([{ field: "contact", message: "빈 값은 쓸 수 없다" }]);
    });

    test.each(["02-123-4567", " 031-1234-5678 "])(
      "연락처 형식에 맞으면(%s) 앞뒤 공백을 없애고 저장한다",
      async (contact) => {
        const { access } = await registered();
        const response = await patchMe(access, { ...VALID, contact }).expect(200);
        expect(response.body.contact).toBe(contact.trim());
      },
    );

    test("길이가 DB 정의(이름 50자)를 넘으면 validation-failed(400)", async () => {
      const { access } = await registered();
      const response = await patchMe(access, { ...VALID, name: "가".repeat(51) }).expect(400);
      expect(response.body.code).toBe("validation-failed");
    });

    test("지갑 주소를 바꾸는 필드는 받지 않는다(모르는 필드는 거부)", async () => {
      const { access } = await registered();
      const response = await patchMe(access, {
        ...VALID,
        walletAddress: "0x0000000000000000000000000000000000000001",
      }).expect(400);
      expect(response.body.code).toBe("validation-failed");
    });
  });

  describe("POST /api/me/withdraw (회원 탈퇴)", () => {
    test("가입 전이면 not-registered(403)", async () => {
      const { access } = await unregistered();
      const response = await withdraw(access).expect(403);
      expect(response.body.code).toBe("not-registered");
    });

    test("계정을 비활성화하고 모든 세션을 지우며 두 쿠키를 지운다", async () => {
      const { wallet, access } = await registered();
      // 다른 브라우저에서도 로그인해 둔다.
      await login(ctx, wallet);
      expect(ctx.users.sessions(wallet.address).length).toBeGreaterThanOrEqual(3);
      const response = await withdraw(access).expect(204);

      const cookies = parseSetCookies(response);
      expect(cookies.erbdi_access?.attributes).toMatchObject({
        path: "/api",
        expires: "Thu, 01 Jan 1970 00:00:00 GMT",
      });
      expect(cookies.erbdi_refresh?.attributes).toMatchObject({
        path: "/api/auth",
        expires: "Thu, 01 Jan 1970 00:00:00 GMT",
      });

      const stored = await ctx.users.findByWalletAddress(wallet.address);
      expect(stored?.isUser).toBe(false);
      expect(ctx.users.sessions(wallet.address)).toEqual([]);
      // 행을 지우지 않고 가입 정보도 그대로 둔다(신청·배지 이력의 참조가 남는다).
      expect(stored?.name).toBe(VALID.name);
    });

    test("탈퇴 뒤 남은 access로는 account-withdrawn(403)이고, 예전 refresh는 갱신되지 않는다", async () => {
      const { access, refresh } = await registered();
      await withdraw(access).expect(204);

      const me = await getMe(access).expect(403);
      expect(me.body.code).toBe("account-withdrawn");

      const list = await request(ctx.server)
        .get("/api/equipment")
        .set("Cookie", cookieHeader({ erbdi_access: access }))
        .expect(403);
      expect(list.body.code).toBe("account-withdrawn");

      const refreshed = await request(ctx.server)
        .post("/api/auth/refresh")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookieHeader({ erbdi_refresh: refresh ?? "" }))
        .expect(401);
      expect(refreshed.body.code).toBe("refresh-token-invalid");
    });

    test("가입 → 탈퇴 뒤 남은 access로 다시 가입하면 account-withdrawn(403)이고 행은 그대로다", async () => {
      const wallet = createTestWallet();
      const { access } = await login(ctx, wallet);
      const signup = (body: object) =>
        request(ctx.server)
          .post("/api/me")
          .set("Origin", ctx.config.webOrigin)
          .set("Cookie", cookieHeader({ erbdi_access: access }))
          .send(body);

      await signup(VALID).expect(201);
      await withdraw(access).expect(204);
      const usersBefore = ctx.users.count;

      const response = await signup({ ...VALID, name: "김철수" }).expect(403);
      expect(response.body).toMatchObject({ code: "account-withdrawn", instance: "/api/me" });
      expect(parseSetCookies(response).erbdi_refresh).toBeUndefined();
      expect(ctx.users.count).toBe(usersBefore);
      expect(await ctx.users.findByWalletAddress(wallet.address)).toMatchObject({
        isUser: false,
        name: VALID.name,
      });
    });

    test("관리자 지갑은 탈퇴할 수 없다(admin-withdrawal-denied), 계정은 그대로다", async () => {
      const { wallet, access } = await registered();
      ctx.chain.admins.add(wallet.address);

      const response = await withdraw(access).expect(403);
      expect(response.body.code).toBe("admin-withdrawal-denied");
      expect((await ctx.users.findByWalletAddress(wallet.address))?.isUser).toBe(true);
    });

    test("노드를 읽지 못하면 관리자 확인을 할 수 없으므로 chain-unavailable(503)", async () => {
      const { wallet, access } = await registered();
      ctx.chain.unavailable = true;

      const response = await withdraw(access).expect(503);
      expect(response.body.code).toBe("chain-unavailable");
      expect((await ctx.users.findByWalletAddress(wallet.address))?.isUser).toBe(true);
    });

    test("탈퇴하면 다른 브라우저의 refresh도 갱신되지 않는다(모든 세션 종료)", async () => {
      const { wallet, access, refresh: browserA } = await registered();
      const { refresh: browserB } = await login(ctx, wallet);
      await withdraw(access).expect(204);

      for (const refresh of [browserA, browserB]) {
        const refreshed = await request(ctx.server)
          .post("/api/auth/refresh")
          .set("Origin", ctx.config.webOrigin)
          .set("Cookie", cookieHeader({ erbdi_refresh: refresh ?? "" }))
          .expect(401);
        expect(refreshed.body.code).toBe("refresh-token-invalid");
      }
    });

    test("탈퇴한 지갑으로 다시 로그인하면 기존 계정을 복구한다(새 계정을 만들지 않는다)", async () => {
      const { wallet, access } = await registered();
      await withdraw(access).expect(204);
      const usersBefore = ctx.users.count;

      const session = await login(ctx, wallet);
      expect(session.refresh).toBeDefined();
      // 복구 로그인은 새 세션 1개만 만든다(탈퇴 때 지운 세션은 돌아오지 않는다).
      expect(ctx.users.sessions(wallet.address)).toHaveLength(1);
      await request(ctx.server)
        .post("/api/auth/refresh")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookieHeader({ erbdi_refresh: session.refresh ?? "" }))
        .expect(204);
      const stored = await ctx.users.findByWalletAddress(wallet.address);
      expect(stored).toMatchObject({ isUser: true, name: VALID.name });
      expect(ctx.users.count).toBe(usersBefore);

      const me = await getMe(session.access).expect(200);
      expect(me.body).toMatchObject({ registered: true, user: { name: VALID.name } });
    });
  });
});
