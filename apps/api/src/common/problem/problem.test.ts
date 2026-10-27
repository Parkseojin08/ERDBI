import { request as httpRequest, type Server } from "node:http";
import { gzipSync } from "node:zlib";
import { Controller, Get, HttpCode, Logger, Module, Post } from "@nestjs/common";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createTestApp, type TestApp } from "../../testing/test-app.ts";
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

  @Get("client-like")
  clientLike(): never {
    // status는 4xx지만 http-errors의 expose가 없다(viem의 HTTP 오류 등). 클라이언트 오류로 보지 않는다.
    throw Object.assign(new Error("노드 응답 400"), { status: 400 });
  }

  @Get("server-http-error")
  serverHttpError(): never {
    // http-errors 형태의 5xx(expose false)
    throw Object.assign(new Error("stream is not readable"), {
      status: 500,
      statusCode: 500,
      expose: false,
    });
  }

  @Post("echo")
  @HttpCode(204)
  echo(): void {}
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

/**
 * Content-Length 없이 chunked로 JSON 본문을 보낸다(supertest는 길이를 붙인다).
 * 서버를 잠깐 열고 응답을 받으면 닫는다.
 */
async function postChunked(
  server: Server,
  path: string,
  chunks: readonly string[],
): Promise<{ status: number | undefined; contentType: string | undefined; text: string }> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("시험 서버 주소를 읽지 못했다");
    }
    const { port } = address;
    return await new Promise((resolve, reject) => {
      const outgoing = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
        (incoming) => {
          let text = "";
          incoming.setEncoding("utf8");
          incoming.on("data", (chunk: string) => {
            text += chunk;
          });
          incoming.on("end", () =>
            resolve({
              status: incoming.statusCode,
              contentType: incoming.headers["content-type"],
              text,
            }),
          );
        },
      );
      outgoing.on("error", reject);
      for (const chunk of chunks) {
        outgoing.write(chunk);
      }
      if (outgoing.getHeader("content-length") !== undefined) {
        reject(new Error("chunked로 보내지 않았다"));
      }
      outgoing.end();
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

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

  describe("본문 해석기(body-parser)의 4xx 오류", () => {
    let errorLog: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      errorLog = vi.spyOn(Logger.prototype, "error");
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    test.each([
      ["200KB", 200_000],
      ["5MB", 5 * 1024 * 1024],
    ])(
      "JSON 본문 상한(100KB)을 넘으면(%s) payload-too-large(413)이고 ERROR 로그가 없다",
      async (_, size) => {
        const response = await request(ctx.server)
          .post("/api/probe/echo")
          .set("Content-Type", "application/json")
          .send(JSON.stringify({ reason: "a".repeat(size) }))
          .expect(413);
        expect(response.headers["content-type"]).toBe("application/problem+json; charset=utf-8");
        expect(response.body).toEqual({
          type: "urn:erbdi:problem:payload-too-large",
          title: PROBLEMS["payload-too-large"].title,
          status: 413,
          instance: "/api/probe/echo",
          code: "payload-too-large",
        });
        // 내부 메시지·한도 값을 드러내지 않는다.
        expect(response.text).not.toMatch(/entity|limit|102400/i);
        expect(errorLog).not.toHaveBeenCalled();
      },
    );

    test("Content-Length 없이(chunked) 상한을 넘어도 payload-too-large(413)", async () => {
      const chunks = ['{"reason":"', ...Array.from({ length: 20 }, () => "a".repeat(10_000)), '"}'];
      const response = await postChunked(ctx.server, "/api/probe/echo", chunks);
      expect(response.status).toBe(413);
      expect(response.contentType).toBe("application/problem+json; charset=utf-8");
      expect(JSON.parse(response.text)).toMatchObject({ code: "payload-too-large", status: 413 });
      expect(errorLog).not.toHaveBeenCalled();
    });

    test("상한 안의 JSON 본문은 그대로 통과한다", async () => {
      await request(ctx.server)
        .post("/api/probe/echo")
        .set("Origin", ctx.config.webOrigin)
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ reason: "a".repeat(90_000) }))
        .expect(204);
    });

    test("지원하지 않는 문자 집합·압축 방식은 unsupported-media-type(415)", async () => {
      const charset = await request(ctx.server)
        .post("/api/probe/echo")
        .set("Content-Type", "application/json; charset=x-unknown")
        .send("{}")
        .expect(415);
      expect(charset.body).toMatchObject({ code: "unsupported-media-type", status: 415 });
      expect(charset.text).not.toContain("X-UNKNOWN");

      const encoding = await request(ctx.server)
        .post("/api/probe/echo")
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "x-unknown")
        .send("{}")
        .expect(415);
      expect(encoding.body).toMatchObject({ code: "unsupported-media-type", status: 415 });
      expect(errorLog).not.toHaveBeenCalled();
    });

    test("압축을 풀 수 없는 본문은 malformed-request(400)", async () => {
      const broken = gzipSync(Buffer.from("{}")).subarray(0, 8);
      const response = await request(ctx.server)
        .post("/api/probe/echo")
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "gzip")
        .send(broken)
        .expect(400);
      expect(response.body).toMatchObject({ code: "malformed-request", status: 400 });
      expect(errorLog).not.toHaveBeenCalled();
    });

    test("expose가 없는 4xx status 오류는 클라이언트 오류로 보지 않고 internal-error다", async () => {
      const response = await request(ctx.server).get("/api/probe/client-like").expect(500);
      expect(response.body).toMatchObject({ code: "internal-error", status: 500 });
      expect(response.text).not.toContain("노드 응답");
      expect(errorLog).toHaveBeenCalledOnce();
    });

    test("http-errors 형태의 5xx는 internal-error이고 ERROR 로그를 남긴다", async () => {
      const response = await request(ctx.server).get("/api/probe/server-http-error").expect(500);
      expect(response.body).toMatchObject({ code: "internal-error", status: 500 });
      expect(response.text).not.toContain("stream");
      expect(errorLog).toHaveBeenCalledOnce();
    });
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
