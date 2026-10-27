import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, type TestApp } from "../testing/test-app.ts";

describe("앱 기반", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("경로는 /api 아래에만 있다", async () => {
    await request(ctx.server).get("/api/unknown").expect(404);
    await request(ctx.server).get("/unknown").expect(404);
  });

  test("X-Powered-By 헤더를 내보내지 않는다", async () => {
    const response = await request(ctx.server).get("/api/unknown");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
