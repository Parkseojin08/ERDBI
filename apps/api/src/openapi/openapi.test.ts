// 명세가 구현과 어긋나지 않는지 검사한다.
// 1) 저장소의 openapi.json = 지금 코드에서 만든 명세 (다르면 npm run openapi -w @erbdi/api)
// 2) 실제 응답 본문의 필드 = 명세의 스키마 필드
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { createSiweMessage } from "viem/siwe";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PROBLEMS } from "../common/problem/problem.ts";
import { testSession } from "../testing/fakes.ts";
import { cookieHeader, login, postLogin, prepareLogin } from "../testing/http.ts";
import { createTestWallet } from "../testing/siwe.ts";
import { createTestApp, type TestApp } from "../testing/test-app.ts";
import { buildOpenApiDocument } from "./openapi.ts";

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

const COMMITTED = join(import.meta.dirname, "..", "..", "openapi.json");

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

  const security = (path: string, method: "get" | "post" | "patch") =>
    document.paths[path]?.[method]?.security;

  const conflict = (path: string, method: "get" | "post") =>
    JSON.stringify(document.paths[path]?.[method]?.responses?.["409"] ?? {});

  const forbidden = (path: string, method: "get" | "post" | "patch" | "delete") =>
    document.paths[path]?.[method]?.responses?.["403"];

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

  test("경로는 백엔드 API 설계 5절·4.1의 엔드포인트뿐이다", () => {
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operations.toSorted()).toEqual([
      "DELETE /api/equipment-categories/{id}",
      "GET /api/equipment",
      "GET /api/equipment-categories",
      "GET /api/equipment/{id}",
      "GET /api/equipment/{id}/badges",
      "GET /api/equipment/{id}/photo",
      "GET /api/me",
      "GET /api/requests",
      "GET /api/requests/{id}",
      "GET /api/requests/{id}/issue-input",
      "GET /api/statistics",
      "GET /api/transactions/{hash}",
      "GET /api/users",
      "PATCH /api/equipment-categories/{id}",
      "PATCH /api/equipment/{id}",
      "PATCH /api/me",
      "POST /api/auth/login",
      "POST /api/auth/logout",
      "POST /api/auth/nonce",
      "POST /api/auth/refresh",
      "POST /api/equipment",
      "POST /api/equipment-categories",
      // 장비 사용 중지·재개: 원본에 없는 기능, 사용자 결정(2026-10-21)으로 추가
      "POST /api/equipment/{id}/resume",
      "POST /api/equipment/{id}/suspend",
      "POST /api/me",
      "POST /api/me/withdraw",
      "POST /api/requests",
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
    for (const [path, method] of [
      ["/api/equipment", "get"],
      ["/api/equipment", "post"],
      ["/api/equipment/{id}", "get"],
      ["/api/equipment/{id}", "patch"],
      ["/api/equipment/{id}/suspend", "post"],
      ["/api/equipment/{id}/resume", "post"],
      ["/api/equipment/{id}/badges", "get"],
      ["/api/equipment/{id}/photo", "get"],
      ["/api/requests", "get"],
      ["/api/requests", "post"],
      ["/api/requests/{id}", "get"],
      ["/api/requests/{id}/issue-input", "get"],
      ["/api/statistics", "get"],
      ["/api/transactions/{hash}", "get"],
      ["/api/users", "get"],
    ] as const) {
      expect(security(path, method), `${method} ${path}`).toEqual([{ erbdi_access: [] }]);
    }
  });

  test("장비 등록·수정은 multipart, 사진 응답은 사진 형식 3가지로 적는다", () => {
    const paths: Record<string, Record<string, Record<string, unknown>>> = JSON.parse(
      JSON.stringify(document.paths),
    );
    expect(paths["/api/equipment"]?.post?.requestBody).toMatchObject({
      content: {
        "multipart/form-data": { schema: { $ref: "#/components/schemas/EquipmentCreateForm" } },
      },
    });
    expect(paths["/api/equipment/{id}"]?.patch?.requestBody).toMatchObject({
      content: {
        "multipart/form-data": { schema: { $ref: "#/components/schemas/EquipmentUpdateForm" } },
      },
    });
    expect(schema("EquipmentCreateForm")).toMatchObject({
      required: ["name"],
      properties: { name: { maxLength: 100 }, photo: { type: "string", format: "binary" } },
    });
    expect(schema("EquipmentUpdateForm").required).toBeUndefined();
    expect(paths["/api/equipment/{id}/photo"]?.get?.responses).toMatchObject({
      "200": {
        content: {
          "image/jpeg": { schema: { type: "string", format: "binary" } },
          "image/png": { schema: { type: "string", format: "binary" } },
          "image/webp": { schema: { type: "string", format: "binary" } },
        },
      },
    });
    const adminResponses = document.paths["/api/equipment"]?.post?.responses ?? {};
    expect(Object.keys(adminResponses).toSorted()).toEqual([
      "201",
      "400",
      "401",
      "403",
      "413",
      "415",
      "503",
    ]);
    expect(adminResponses["403"]).toMatchObject({
      description: expect.stringContaining("admin-required"),
    });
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

  test("equipment-suspended는 관리자 발급 입력에만 적고 대여자 신청 409에는 없다", () => {
    expect(conflict("/api/requests", "post")).toContain("equipment-unavailable");
    expect(conflict("/api/requests", "post")).not.toContain("equipment-suspended");
    expect(conflict("/api/requests/{id}/issue-input", "get")).toContain("equipment-suspended");
  });

  test("가입·관리자 권한 경로와 GET /api/me는 403 account-withdrawn을 적는다", () => {
    for (const [path, method] of [
      ["/api/me", "get"],
      ["/api/me", "patch"],
      ["/api/me/withdraw", "post"],
      ["/api/equipment", "get"],
      ["/api/equipment", "post"],
      ["/api/equipment/{id}", "get"],
      ["/api/equipment/{id}", "patch"],
      ["/api/equipment/{id}/suspend", "post"],
      ["/api/equipment/{id}/resume", "post"],
      ["/api/equipment/{id}/badges", "get"],
      ["/api/equipment/{id}/photo", "get"],
      ["/api/equipment-categories", "get"],
      ["/api/equipment-categories", "post"],
      ["/api/equipment-categories/{id}", "patch"],
      ["/api/equipment-categories/{id}", "delete"],
      ["/api/requests", "get"],
      ["/api/requests", "post"],
      ["/api/requests/{id}", "get"],
      ["/api/requests/{id}/issue-input", "get"],
      ["/api/statistics", "get"],
      ["/api/transactions/{hash}", "get"],
      ["/api/users", "get"],
      // 가입(POST /api/me): 탈퇴 계정은 다시 가입하지 않고 로그인으로 복구한다(2026-10-22 결정).
      ["/api/me", "post"],
    ] as const) {
      expect(forbidden(path, method), `${method} ${path}`).toMatchObject({
        description: expect.stringContaining("account-withdrawn"),
      });
    }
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

      const signup = { name: "이름", department: "부서", contact: "010-1234-5678" };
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

    test("장비·신청 응답 → Equipment·EquipmentPage·RentalRequest·RentalRequestPage", async () => {
      const wallet = createTestWallet();
      const user = await ctx.users.create(
        {
          name: "이름",
          department: "부서",
          contact: "010-1234-5678",
          walletAddress: wallet.address,
        },
        testSession(),
      );
      if (user === null) {
        throw new Error("시험 사용자를 만들지 못했다");
      }
      ctx.requests.users.set(user.id, user);
      ctx.chain.admins.add(wallet.address);
      const { access } = await login(ctx, wallet);
      const cookie = cookieHeader({ erbdi_access: access });
      const send = (method: "post" | "patch", path: string) =>
        request(ctx.server)[method](path).set("Origin", ctx.config.webOrigin).set("Cookie", cookie);

      const form = { name: "카메라" };
      expectMatchesSchema(form, "EquipmentCreateForm");
      expectMatchesSchema(form, "EquipmentUpdateForm");
      const created = await send("post", "/api/equipment").field("name", form.name).expect(201);
      expectMatchesSchema(created.body, "Equipment");
      const id = String(created.body.id);
      const updated = await send("patch", `/api/equipment/${id}`).field("name", "새 이름");
      expectMatchesSchema(updated.body, "Equipment");
      const detail = await request(ctx.server).get(`/api/equipment/${id}`).set("Cookie", cookie);
      // 시험 지갑이 관리자라 관리자 상세(권한자 정보 포함, 유효 대여권 없음)가 온다.
      expectMatchesSchema(detail.body, "EquipmentAdminDetail");

      const equipmentPage = await request(ctx.server)
        .get("/api/equipment")
        .set("Cookie", cookie)
        .expect(200);
      // 시험 지갑이 관리자라 관리자 목록(행에 사용 중지 여부 포함)이 온다.
      expectMatchesSchema(equipmentPage.body, "EquipmentAdminPage");
      expectMatchesSchema(equipmentPage.body.items[0], "EquipmentAdminListItem");
      expect(Object.keys(equipmentPage.body.items[0]).toSorted()).toEqual(
        Object.keys(schema("EquipmentAdminListItem").properties ?? {}).toSorted(),
      );

      // 관리자를 해제하면 같은 토큰으로 대여자 모양(사용 중지 여부 없음)을 받는다.
      ctx.chain.admins.delete(wallet.address);
      const renterPage = await request(ctx.server)
        .get("/api/equipment")
        .set("Cookie", cookie)
        .expect(200);
      expectMatchesSchema(renterPage.body, "EquipmentPage");
      expect(Object.keys(renterPage.body.items[0]).toSorted()).toEqual(
        Object.keys(schema("EquipmentListItem").properties ?? {}).toSorted(),
      );
      const renterDetail = await request(ctx.server)
        .get(`/api/equipment/${id}`)
        .set("Cookie", cookie)
        .expect(200);
      expect(Object.keys(renterDetail.body).toSorted()).toEqual(
        Object.keys(schema("EquipmentDetail").properties ?? {}).toSorted(),
      );
      ctx.chain.admins.add(wallet.address);

      ctx.requests.equipment.set(id, "새 이름");
      const body = { equipmentId: id, reason: "사유" };
      expectMatchesSchema(body, "RentalRequestCreate");
      const requested = await send("post", "/api/requests").send(body).expect(201);
      expectMatchesSchema(requested.body, "RentalRequest");
      expectMatchesSchema(requested.body.equipment, "RentalRequestEquipment");
      expectMatchesSchema(requested.body.requester, "RentalRequestRequester");
      expect(Object.keys(requested.body).toSorted()).toEqual(
        Object.keys(schema("RentalRequest").properties ?? {}).toSorted(),
      );

      const requestPage = await request(ctx.server)
        .get("/api/requests")
        .set("Cookie", cookie)
        .expect(200);
      expectMatchesSchema(requestPage.body, "RentalRequestPage");
      expectMatchesSchema(requestPage.body.items[0], "RentalRequest");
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
