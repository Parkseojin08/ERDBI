import { All, Controller, Get, HttpCode, Module } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, type TestApp } from "../testing/test-app.ts";

@Controller("probe")
class ProbeController {
  @Get()
  read(): { ok: true } {
    return { ok: true };
  }

  @All("write")
  @HttpCode(204)
  write(): void {}
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe("Origin 확인", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({
      config: { webOrigin: "http://localhost:5173" },
      imports: [ProbeModule],
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("웹 주소에서 온 상태 변경 요청은 통과한다", async () => {
    await request(ctx.server)
      .post("/api/probe/write")
      .set("Origin", "http://localhost:5173")
      .expect(204);
  });

  test.each([
    ["다른 사이트", "http://evil.example"],
    ["포트가 다름", "http://localhost:5174"],
    ["스킴이 다름", "https://localhost:5173"],
    ["호스트 표기가 다름", "http://127.0.0.1:5173"],
    ["null 출처", "null"],
  ])("%s이면 거부한다", async (_name, origin) => {
    const response = await request(ctx.server)
      .post("/api/probe/write")
      .set("Origin", origin)
      .expect(403);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.body).toMatchObject({
      type: "urn:erbdi:problem:origin-not-allowed",
      status: 403,
      code: "origin-not-allowed",
    });
  });

  test("Origin 헤더가 없는 상태 변경 요청은 거부한다", async () => {
    const response = await request(ctx.server).post("/api/probe/write").expect(403);
    expect(response.body.code).toBe("origin-not-allowed");
  });

  test.each(["put", "patch", "delete"] as const)("%s도 확인한다", async (method) => {
    const agent = request(ctx.server);
    await agent[method]("/api/probe/write").expect(403);
    await agent[method]("/api/probe/write").set("Origin", "http://localhost:5173").expect(204);
  });

  test("조회 요청은 Origin을 확인하지 않는다", async () => {
    await request(ctx.server).get("/api/probe").expect(200);
    await request(ctx.server).get("/api/probe").set("Origin", "http://evil.example").expect(200);
  });
});
