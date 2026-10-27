import type { LowercaseAddress } from "@erbdi/shared";
import { Controller, Get, Module } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { WalletAddress } from "../../../src/auth/guards/login.guard.ts";
import { CurrentUser } from "../../../src/auth/guards/registered.guard.ts";
import { RequireAdmin, RequireLogin, RequireRegistered } from "../../../src/auth/guards/require.ts";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";
import { UsersModule } from "../../../src/users/users.module.ts";
import type { User } from "../../../src/users/users.repository.ts";

@Controller("probe")
class ProbeController {
  @Get("login")
  @RequireLogin()
  forLogin(@WalletAddress() address: LowercaseAddress): { address: string } {
    return { address };
  }

  @Get("registered")
  @RequireRegistered()
  forRegistered(@CurrentUser() user: User): { name: string; address: string } {
    return { name: user.name, address: user.walletAddress };
  }

  @Get("admin")
  @RequireAdmin()
  forAdmin(@CurrentUser() user: User): { name: string } {
    return { name: user.name };
  }
}

@Module({ imports: [UsersModule], controllers: [ProbeController] })
class ProbeModule {}

describe("권한 확인 (로그인·가입·관리자)", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ imports: [ProbeModule] });
  });

  beforeEach(() => {
    ctx.chain.admins.clear();
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const get = (path: string, access?: string) => {
    const pending = request(ctx.server).get(`/api/probe/${path}`);
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  async function register(wallet: TestWallet, name = "홍길동"): Promise<void> {
    await ctx.users.create(
      { name, department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
      testSession(),
    );
  }

  test.each(["login", "registered", "admin"])(
    "%s: 로그인하지 않으면 unauthenticated(401)",
    async (path) => {
      const response = await get(path).expect(401);
      expect(response.body).toMatchObject({ status: 401, code: "unauthenticated" });
    },
  );

  test("로그인만 한 지갑(가입 전): 로그인 경로는 통과, 가입·관리자 경로는 not-registered(403)", async () => {
    const wallet = createTestWallet();
    ctx.chain.admins.add(wallet.address);
    const { access } = await login(ctx, wallet);

    expect((await get("login", access).expect(200)).body).toEqual({ address: wallet.address });
    for (const path of ["registered", "admin"]) {
      const response = await get(path, access).expect(403);
      expect(response.headers["content-type"]).toContain("application/problem+json");
      expect(response.body).toMatchObject({ status: 403, code: "not-registered" });
    }
  });

  test("가입한 대여자: 가입 경로는 통과, 관리자 경로는 admin-required(403)", async () => {
    const wallet = createTestWallet();
    await register(wallet);
    const { access } = await login(ctx, wallet);

    expect((await get("registered", access).expect(200)).body).toEqual({
      name: "홍길동",
      address: wallet.address,
    });
    const response = await get("admin", access).expect(403);
    expect(response.body).toMatchObject({ status: 403, code: "admin-required" });
  });

  test("가입한 관리자: 관리자 경로를 통과한다", async () => {
    const wallet = createTestWallet();
    await register(wallet, "관리자");
    ctx.chain.admins.add(wallet.address);
    const { access } = await login(ctx, wallet);

    expect((await get("admin", access).expect(200)).body).toEqual({ name: "관리자" });
  });

  test("관리자 확인은 요청마다 컨트랙트를 조회하고, 해제가 같은 토큰에 바로 반영된다", async () => {
    const wallet = createTestWallet();
    await register(wallet);
    ctx.chain.admins.add(wallet.address);
    const { access } = await login(ctx, wallet);
    const calls = ctx.chain.calls;

    await get("admin", access).expect(200);
    await get("admin", access).expect(200);
    expect(ctx.chain.calls).toBe(calls + 2);

    ctx.chain.admins.delete(wallet.address);
    await get("admin", access).expect(403);
    ctx.chain.admins.add(wallet.address);
    await get("admin", access).expect(200);
    expect(ctx.chain.calls).toBe(calls + 4);
  });

  test("로그인·가입 경로는 컨트랙트를 조회하지 않는다", async () => {
    const wallet = createTestWallet();
    await register(wallet);
    const { access } = await login(ctx, wallet);
    const calls = ctx.chain.calls;

    await get("login", access).expect(200);
    await get("registered", access).expect(200);
    expect(ctx.chain.calls).toBe(calls);
  });

  test("노드를 읽지 못하면 관리자 경로는 chain-unavailable(503)", async () => {
    const wallet = createTestWallet();
    await register(wallet);
    ctx.chain.admins.add(wallet.address);
    const { access } = await login(ctx, wallet);
    ctx.chain.unavailable = true;

    const response = await get("admin", access).expect(503);
    expect(response.body.code).toBe("chain-unavailable");
    await get("registered", access).expect(200);
  });
});
