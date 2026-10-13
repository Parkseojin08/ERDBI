import { Controller, Get, HttpCode, Module, Post } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, type TestApp } from "../testing/test-app.ts";
import { buildProblem, PROBLEMS, ProblemException, problemCodeForStatus } from "./problem.ts";

@Controller("probe")
class ProbeController {
  @Get("problem")
  problem(): never {
    throw new ProblemException("not-found", { detail: "장비가 없다" });
  }

  @Get("crash")
  crash(): never {
    throw new Error("비밀 내부 정보");
  }

  @Post("echo")
  @HttpCode(204)
  echo(): void {}
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe("problem details 응답", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ imports: [ProbeModule] });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  test("ProblemException은 코드에 맞는 problem+json이 된다", async () => {
    const response = await request(ctx.server).get("/api/probe/problem").expect(404);
    expect(response.headers["content-type"]).toBe("application/problem+json; charset=utf-8");
    expect(response.body).toEqual({
      type: "urn:erbdi:problem:not-found",
      title: PROBLEMS["not-found"].title,
      status: 404,
      detail: "장비가 없다",
      instance: "/api/probe/problem",
      code: "not-found",
    });
  });

  test("없는 경로는 not-found", async () => {
    const response = await request(ctx.server).get("/api/nowhere?x=1").expect(404);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.body).toEqual({
      type: "urn:erbdi:problem:not-found",
      title: PROBLEMS["not-found"].title,
      status: 404,
      instance: "/api/nowhere",
      code: "not-found",
    });
  });

  test("깨진 JSON 본문은 malformed-request", async () => {
    const response = await request(ctx.server)
      .post("/api/probe/echo")
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(response.body).toMatchObject({ code: "malformed-request", status: 400 });
  });

  test("처리하지 않은 예외는 internal-error이고 내용을 드러내지 않는다", async () => {
    const response = await request(ctx.server).get("/api/probe/crash").expect(500);
    expect(response.body).toEqual({
      type: "urn:erbdi:problem:internal-error",
      title: PROBLEMS["internal-error"].title,
      status: 500,
      instance: "/api/probe/crash",
      code: "internal-error",
    });
    expect(response.text).not.toContain("비밀 내부 정보");
  });
});

describe("buildProblem", () => {
  test("errors를 주면 확장 멤버로 넣는다", () => {
    const errors = [{ field: "name", message: "빈 값" }];
    expect(buildProblem("malformed-request", "/api/me", { errors })).toMatchObject({ errors });
  });
});

describe("problemCodeForStatus", () => {
  test.each([
    [400, "malformed-request"],
    [404, "not-found"],
    [405, "malformed-request"],
    [413, "payload-too-large"],
    [415, "unsupported-media-type"],
    [500, "internal-error"],
    [503, "internal-error"],
  ])("%i → %s", (status, code) => {
    expect(problemCodeForStatus(status)).toBe(code);
  });
});
