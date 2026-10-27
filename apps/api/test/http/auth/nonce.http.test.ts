import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

describe("POST /api/auth/nonce", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ config: { nonceTtlMs: 120_000 } });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const issue = () =>
    request(ctx.server).post("/api/auth/nonce").set("Origin", ctx.config.webOrigin).expect(200);

  test("로그인 없이 nonce와 만료 시각을 받는다", async () => {
    const before = Date.now();
    const response = await issue();

    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(Object.keys(response.body).toSorted()).toEqual(["expiresAt", "nonce"]);
    expect(response.body.nonce).toMatch(/^[a-zA-Z0-9]{8,}$/);
    const expiresAt = Date.parse(response.body.expiresAt);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 120_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 120_000);
  });

  test("요청마다 다른 nonce를 준다", async () => {
    const [first, second] = await Promise.all([issue(), issue()]);
    expect(first.body.nonce).not.toBe(second.body.nonce);
  });

  test("Origin이 다르면 발급하지 않는다", async () => {
    await request(ctx.server)
      .post("/api/auth/nonce")
      .set("Origin", "http://evil.example")
      .expect(403);
  });
});
