// 명세가 구현과 어긋나지 않는지 검사한다.
// 1) 저장소의 openapi.json = 지금 코드에서 만든 명세 (다르면 npm run openapi -w @erbdi/api)
// 2) 실제 응답 본문의 필드 = 명세의 스키마 필드
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { createSiweMessage } from "viem/siwe";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PROBLEMS } from "./common/problem.ts";
import { buildOpenApiDocument } from "./openapi.ts";
import { cookieHeader, login, postLogin, prepareLogin } from "./testing/http.ts";
import { createTestWallet } from "./testing/siwe.ts";
import { createTestApp, type TestApp } from "./testing/test-app.ts";

/** 검사에 쓰는 만큼만 적은 명세의 모양 */
interface Operation {
  readonly security?: unknown;
  readonly responses?: Readonly<Record<string, unknown>>;
}

interface Document {
  readonly info: { readonly description: string };
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>;
  readonly components: {
    readonly schemas: Readonly<Record<string, Schema>>;
    readonly securitySchemes: Readonly<Record<string, unknown>>;
  };
}

interface Schema {
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
}

const COMMITTED = join(import.meta.dirname, "..", "openapi.json");

describe("OpenAPI 명세", () => {
  let ctx: TestApp;
  let document: Document;

  beforeAll(async () => {
    ctx = await createTestApp();
    // JSON으로 한 번 바꿔 파일에 쓰는 것과 같은 모양(undefined 제거)으로 만든다.
    const parsed: Document = JSON.parse(JSON.stringify(buildOpenApiDocument(ctx.app)));
    document = parsed;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  function schema(name: string): Schema {
    const found = document.components.schemas[name];
    if (found === undefined) {
      throw new Error(`명세에 스키마가 없다: ${name}`);
    }
    return found;
  }

  const security = (path: string, method: "get" | "post") =>
    document.paths[path]?.[method]?.security;

  /** 응답 본문의 필드가 스키마의 필드와 같고, 필수 필드가 모두 있는지 본다. */
  function expectMatchesSchema(body: object, name: string): void {
    const { properties = {}, required = [] } = schema(name);
    const documented = Object.keys(properties);
    for (const key of Object.keys(body)) {
      expect(documented, `${name}: 명세에 없는 필드 ${key}`).toContain(key);
    }
    for (const key of required) {
      expect(Object.keys(body), `${name}: 필수 필드 ${key} 없음`).toContain(key);
    }
  }

  test("저장소의 openapi.json이 지금 코드의 명세와 같다", () => {
    const committed: unknown = JSON.parse(readFileSync(COMMITTED, "utf8"));
    expect(committed, "npm run openapi -w @erbdi/api 로 다시 만든다").toEqual(document);
  });

  test("경로는 백엔드 API 설계 5절·4.1의 3단계 엔드포인트뿐이다", () => {
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operations.toSorted()).toEqual([
      "GET /api/me",
      "POST /api/auth/login",
      "POST /api/auth/logout",
      "POST /api/auth/nonce",
      "POST /api/auth/refresh",
      "POST /api/me",
    ]);
  });

  test("오류 코드 목록이 구현의 목록과 같다", () => {
    expect(schema("ProblemResponse").properties).toMatchObject({
      code: { enum: Object.keys(PROBLEMS) },
    });
    for (const code of Object.keys(PROBLEMS)) {
      expect(document.info.description).toContain(`\`${code}\``);
    }
  });

  test("쿠키 이름·속성과 로그인 메시지 형식을 설명에 적는다", () => {
    const text = document.info.description;
    expect(text).toContain("HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=900");
    expect(text).toContain("HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=604800");
    expect(text).toContain("wants you to sign in with your Ethereum account:");
    expect(text).toContain("Chain ID: 31337");
    expect(Object.keys(document.components.securitySchemes).toSorted()).toEqual([
      "erbdi_access",
      "erbdi_refresh",
    ]);
  });

  test("로그인 메시지 예시는 createSiweMessage가 만드는 메시지와 같다(EIP-4361 ABNF)", () => {
    // 웹이 보내는 것과 같이 statement 없이 만든다. statement는 ASCII만 허용된다.
    const expected = createSiweMessage({
      address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      chainId: 31337,
      domain: "localhost:5173",
      nonce: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
      uri: "http://localhost:5173",
      version: "1",
      issuedAt: new Date("2026-10-12T00:00:00.000Z"),
    });
    const block = /```\n(?<example>[^`]+)\n```/.exec(document.info.description);
    expect(block?.groups?.example).toBe(expected);
    expect(schema("LoginRequest").properties).toMatchObject({ message: { example: expected } });
  });

  test("로그인이 필요한 경로에 쿠키 인증을 적는다", () => {
    expect(security("/api/me", "get")).toEqual([{ erbdi_access: [] }]);
    expect(security("/api/me", "post")).toEqual([{ erbdi_access: [] }]);
    expect(security("/api/auth/refresh", "post")).toEqual([{ erbdi_refresh: [] }]);
    expect(security("/api/auth/nonce", "post")).toBeUndefined();
    expect(security("/api/auth/login", "post")).toBeUndefined();
    expect(security("/api/auth/logout", "post")).toBeUndefined();
  });

  test("경로별 오류 응답은 problem+json 스키마를 가리킨다", () => {
    const responses = document.paths["/api/me"]?.post?.responses ?? {};
    expect(Object.keys(responses).toSorted()).toEqual(["201", "400", "401", "403", "409", "503"]);
    expect(responses["409"]).toMatchObject({
      description: expect.stringContaining("already-registered"),
      content: {
        "application/problem+json": { schema: { $ref: "#/components/schemas/ProblemResponse" } },
      },
    });
  });

  describe("실제 응답과 스키마", () => {
    test("POST /api/auth/nonce → NonceResponse", async () => {
      const response = await request(ctx.server)
        .post("/api/auth/nonce")
        .set("Origin", ctx.config.webOrigin)
        .expect(200);
      expectMatchesSchema(response.body, "NonceResponse");
    });

    test("POST /api/auth/login → LoginResponse, 요청은 LoginRequest", async () => {
      const body = await prepareLogin(ctx, createTestWallet());
      expectMatchesSchema(body, "LoginRequest");
      const response = await postLogin(ctx, body).expect(200);
      expectMatchesSchema(response.body, "LoginResponse");
    });

    test("POST·GET /api/me → MeResponse·UserProfile, 요청은 SignupRequest", async () => {
      const { access } = await login(ctx, createTestWallet());
      const cookie = cookieHeader({ erbdi_access: access });
      const before = await request(ctx.server).get("/api/me").set("Cookie", cookie).expect(200);
      expectMatchesSchema(before.body, "MeResponse");

      const signup = { name: "이름", department: "부서", contact: "연락처" };
      expectMatchesSchema(signup, "SignupRequest");
      const created = await request(ctx.server)
        .post("/api/me")
        .set("Origin", ctx.config.webOrigin)
        .set("Cookie", cookie)
        .send(signup)
        .expect(201);
      expectMatchesSchema(created.body, "MeResponse");
      expectMatchesSchema(created.body.user, "UserProfile");
    });

    test("오류 응답 → ProblemResponse", async () => {
      const invalid = await request(ctx.server)
        .post("/api/auth/login")
        .set("Origin", ctx.config.webOrigin)
        .send({})
        .expect(400);
      expectMatchesSchema(invalid.body, "ProblemResponse");
      expectMatchesSchema(invalid.body.errors[0], "ProblemFieldErrorResponse");

      const unauthenticated = await request(ctx.server).get("/api/me").expect(401);
      expectMatchesSchema(unauthenticated.body, "ProblemResponse");
    });
  });
});
