// JSON 본문 경로의 본문 형식 검사(백엔드 API 설계 4.7절: 415 unsupported-media-type).
// 본문 해석기가 읽지 않는 형식(text/plain 등)을 입력값 오류(400)가 아니라 415로 거부한다.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

type Method = "post" | "patch";

describe("JSON 본문 경로의 본문 형식", () => {
  let ctx: TestApp;
  let admin: string;
  let renter: string;
  let unregistered: string;
  let categoryId: string;

  /** 경로별로 그 경로를 쓸 수 있는 사용자의 access token */
  let routes: ReadonlyArray<readonly [Method, string, () => string | undefined]>;

  const send = (method: Method, path: string, access: string | undefined) => {
    const pending = request(ctx.server)[method](path).set("Origin", ctx.config.webOrigin);
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  async function signIn(name: string): Promise<string> {
    const wallet = createTestWallet();
    await ctx.users.create(
      { name, department: "부서", contact: "010-1234-5678", walletAddress: wallet.address },
      testSession(),
    );
    if (name === "관리자") {
      ctx.chain.admins.add(wallet.address);
    }
    return (await login(ctx, wallet)).access;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await signIn("관리자");
    renter = await signIn("대여자");
    unregistered = (await login(ctx, createTestWallet())).access;
    const created = await ctx.categories.create("시험 분류");
    if (created.kind !== "ok") {
      throw new Error("시험 분류를 만들지 못했다");
    }
    categoryId = created.category.id;
    routes = [
      ["post", "/api/auth/login", () => undefined],
      ["post", "/api/me", () => unregistered],
      ["patch", "/api/me", () => renter],
      ["post", "/api/requests", () => renter],
      ["post", "/api/equipment-categories", () => admin],
      ["patch", `/api/equipment-categories/${categoryId}`, () => admin],
    ];
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test.each([
    ["text/plain", '{"name":"x"}'],
    ["text/plain; charset=utf-8", "name=x"],
    ["application/x-www-form-urlencoded", "name=x"],
    ["application/xml", "<name>x</name>"],
  ])("Content-Type %s 본문은 6개 경로 모두 unsupported-media-type(415)", async (type, body) => {
    for (const [method, path, access] of routes) {
      const response = await send(method, path, access())
        .set("Content-Type", type)
        .send(body)
        .expect(415);
      expect(response.body, `${method} ${path}`).toMatchObject({
        type: "urn:erbdi:problem:unsupported-media-type",
        status: 415,
        code: "unsupported-media-type",
        instance: path.split("?")[0],
      });
      expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    }
  });

  test("Content-Type 없이 본문을 보내도 unsupported-media-type(415)", async () => {
    for (const [method, path, access] of routes) {
      const pending = send(method, path, access());
      pending.unset("Content-Type");
      const response = await pending.send(Buffer.from('{"name":"x"}')).expect(415);
      expect(response.body.code, `${method} ${path}`).toBe("unsupported-media-type");
    }
  });

  test("application/json(문자 집합 지정 포함)은 입력 검증까지 간다", async () => {
    for (const type of ["application/json", "application/json; charset=utf-8"]) {
      const response = await send("post", "/api/requests", renter)
        .set("Content-Type", type)
        .send(JSON.stringify({ reason: "사유" }))
        .expect(400);
      expect(response.body.code, type).toBe("validation-failed");
    }
    const created = await send("post", "/api/equipment-categories", admin)
      .set("Content-Type", "application/json; charset=utf-8")
      .send(JSON.stringify({ name: "새 분류" }))
      .expect(201);
    expect(created.body.name).toBe("새 분류");
  });

  test("본문이 없으면(길이 0) 형식과 관계없이 입력 검증이 판단한다", async () => {
    const response = await send("post", "/api/requests", renter)
      .set("Content-Type", "text/plain")
      .expect(400);
    expect(response.body.code).toBe("validation-failed");
  });

  test("로그인·권한 확인이 본문 형식보다 먼저다", async () => {
    const anonymous = await send("post", "/api/requests", undefined)
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(401);
    expect(anonymous.body.code).toBe("unauthenticated");
    const notAdmin = await send("post", "/api/equipment-categories", renter)
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
    expect(notAdmin.body.code).toBe("admin-required");
    const noOrigin = await request(ctx.server)
      .post("/api/auth/login")
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(403);
    expect(noOrigin.body.code).toBe("origin-not-allowed");
  });

  test("본문을 받지 않는 경로는 본문 형식을 보지 않는다", async () => {
    const response = await send("post", "/api/auth/nonce", undefined)
      .set("Content-Type", "text/plain")
      .send("x")
      .expect(200);
    expect(typeof response.body.nonce).toBe("string");
  });
});
