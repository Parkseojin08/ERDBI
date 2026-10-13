import { Body, Controller, Module, Post } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestApp, type TestApp } from "../testing/test-app.ts";
import { countCharacters, RequiredText, trimValue } from "./validation.ts";

class ProbeDto {
  @RequiredText(5)
  name!: string;

  @RequiredText()
  reason!: string;
}

@Controller("probe")
class ProbeController {
  @Post()
  create(@Body() dto: ProbeDto): ProbeDto {
    return dto;
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe("입력 검증", () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ imports: [ProbeModule] });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const post = (body: object) =>
    request(ctx.server).post("/api/probe").set("Origin", ctx.config.webOrigin).send(body);

  test("앞뒤 공백을 없앤 값을 넘긴다", async () => {
    const response = await post({ name: "  가나다 ", reason: "\t사유\n" }).expect(201);
    expect(response.body).toEqual({ name: "가나다", reason: "사유" });
  });

  test.each([
    ["빈 값", ""],
    ["공백만 있는 값", "   "],
    ["탭·줄바꿈만 있는 값", "\t\n"],
    ["전각 공백만 있는 값", "　　"],
  ])("%s은 거부한다", async (_name, value) => {
    const response = await post({ name: value, reason: "사유" }).expect(400);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.body).toMatchObject({
      type: "urn:erbdi:problem:validation-failed",
      status: 400,
      code: "validation-failed",
      instance: "/api/probe",
      errors: [{ field: "name", message: "빈 값은 쓸 수 없다" }],
    });
  });

  test.each([
    ["없는 필드", { reason: "사유" }],
    ["null", { name: null, reason: "사유" }],
    ["숫자", { name: 1, reason: "사유" }],
    ["배열", { name: ["a"], reason: "사유" }],
  ])("%s는 거부한다", async (_name, body) => {
    const response = await post(body).expect(400);
    expect(response.body).toMatchObject({
      code: "validation-failed",
      errors: [{ field: "name" }],
    });
  });

  test("길이는 공백을 없앤 뒤의 글자 수로 센다", async () => {
    await post({ name: "  12345  ", reason: "사유" }).expect(201);
    await post({ name: "가나다라마", reason: "사유" }).expect(201);
    // 코드 포인트 5개(UTF-16으로는 10) → VARCHAR(5)에 들어간다.
    await post({ name: "😀😀😀😀😀", reason: "사유" }).expect(201);
    const response = await post({ name: "123456", reason: "사유" }).expect(400);
    expect(response.body.errors).toEqual([{ field: "name", message: "5자 이하여야 한다" }]);
  });

  test("상한이 없는 필드는 길이를 제한하지 않는다", async () => {
    await post({ name: "이름", reason: "가".repeat(5000) }).expect(201);
  });

  test("U+0000이 든 값은 거부한다", async () => {
    const response = await post({ name: "a\u0000b", reason: "사유" }).expect(400);
    expect(response.body.errors).toEqual([{ field: "name", message: "쓸 수 없는 문자가 있다" }]);
  });

  test("정의하지 않은 필드는 거부한다", async () => {
    const response = await post({ name: "이름", reason: "사유", role: "admin" }).expect(400);
    expect(response.body).toMatchObject({ code: "validation-failed", errors: [{ field: "role" }] });
  });

  test("여러 필드가 틀리면 모두 알린다", async () => {
    const response = await post({ name: " ", reason: "" }).expect(400);
    expect(response.body.errors.map((error: { field: string }) => error.field)).toEqual([
      "name",
      "reason",
    ]);
  });

  test("본문이 객체가 아니면 거부한다", async () => {
    const response = await request(ctx.server)
      .post("/api/probe")
      .set("Origin", ctx.config.webOrigin)
      .set("Content-Type", "application/json")
      .send("[]")
      .expect(400);
    expect(response.body.code).toBe("validation-failed");
  });
});

describe("도우미", () => {
  test("trimValue는 문자열만 바꾼다", () => {
    expect(trimValue("  a b  ")).toBe("a b");
    expect(trimValue(3)).toBe(3);
    expect(trimValue(null)).toBeNull();
  });

  test("countCharacters는 코드 포인트를 센다", () => {
    expect(countCharacters("가나다")).toBe(3);
    expect(countCharacters("😀")).toBe(1);
  });
});
