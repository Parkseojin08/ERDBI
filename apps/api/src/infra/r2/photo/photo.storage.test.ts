// PhotoStorage가 R2(S3 호환 API)에 보내는 HTTP 요청과 응답 해석을 확인한다.
// 실제 SDK 클라이언트를 쓰고 HTTP 전송만 대역으로 바꾼다. 실제 R2는 통합 테스트(test/)가 확인한다.
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { describe, expect, test } from "vitest";
import { TEST_CONFIG } from "../../../testing/test-app.ts";
import { PhotoStorageError, photoKey } from "./photo.key.ts";
import { PhotoStorage } from "./photo.storage.ts";

const PHOTO_ID = "0199d2f0-7c1a-7abc-8def-0123456789ab";
const CONFIG = { ...TEST_CONFIG, r2: { ...TEST_CONFIG.r2, bucket: "test-bucket" } };
const ENDPOINT = "https://r2.test";

interface SentRequest {
  readonly method: string;
  readonly path: string;
  readonly contentType: string | undefined;
  readonly body: unknown;
}

interface FakeResponse {
  readonly statusCode: number;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array | string;
}

const NOT_FOUND: FakeResponse = {
  statusCode: 404,
  headers: { "content-type": "application/xml" },
  body: `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>`,
};

/** HTTP 전송 대역: 보낸 요청을 기록하고 정해 둔 응답을 돌려준다. */
function createStorage(respond: () => FakeResponse) {
  const sent: SentRequest[] = [];
  const client = new S3Client({
    region: "auto",
    endpoint: ENDPOINT,
    forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
    maxAttempts: 1,
    requestHandler: {
      handle(request: {
        method: string;
        path: string;
        headers: Record<string, string>;
        body?: unknown;
      }) {
        sent.push({
          method: request.method,
          path: request.path,
          contentType: request.headers["content-type"],
          body: request.body,
        });
        const { statusCode, headers = {}, body = "" } = respond();
        return Promise.resolve({
          response: { statusCode, headers, body: Readable.from([Buffer.from(body)]) },
        });
      },
      updateHttpClientConfig() {},
      httpHandlerConfigs: () => ({}),
    },
  });
  return { storage: new PhotoStorage(client, CONFIG), sent };
}

describe("photoKey", () => {
  test("키는 equipment/<photo_id>이고 확장자가 없다", () => {
    expect(photoKey(PHOTO_ID)).toBe(`equipment/${PHOTO_ID}`);
  });

  test.each(["", "abc", "../secret", `${PHOTO_ID}/x`, PHOTO_ID.toUpperCase(), `${PHOTO_ID}.png`])(
    "UUID가 아닌 값 %j는 거부한다",
    (value) => {
      expect(() => photoKey(value)).toThrow(PhotoStorageError);
    },
  );
});

describe("PhotoStorage", () => {
  test("put: 버킷의 equipment/<photo_id>에 본문과 Content-Type을 보낸다", async () => {
    const { storage, sent } = createStorage(() => ({ statusCode: 200 }));
    const bytes = Uint8Array.from([1, 2, 3]);

    await storage.put(PHOTO_ID, bytes, "image/png");

    expect(sent).toEqual([
      {
        method: "PUT",
        path: `/test-bucket/equipment/${PHOTO_ID}`,
        contentType: "image/png",
        body: bytes,
      },
    ]);
  });

  test("get: 본문과 저장된 Content-Type을 돌려준다", async () => {
    const bytes = Uint8Array.from([9, 8, 7]);
    const { storage, sent } = createStorage(() => ({
      statusCode: 200,
      headers: { "content-type": "image/webp", "content-length": "3" },
      body: bytes,
    }));

    const photo = await storage.get(PHOTO_ID);

    expect(photo?.contentType).toBe("image/webp");
    expect(Array.from(photo?.bytes ?? [])).toEqual([9, 8, 7]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: "GET",
      path: `/test-bucket/equipment/${PHOTO_ID}`,
    });
  });

  test("get: 객체가 없으면(404 NoSuchKey) null", async () => {
    const { storage } = createStorage(() => NOT_FOUND);
    expect(await storage.get(PHOTO_ID)).toBeNull();
  });

  test("get: 응답에 Content-Type이 없으면 PhotoStorageError", async () => {
    const { storage } = createStorage(() => ({ statusCode: 200, body: Uint8Array.from([1]) }));
    await expect(storage.get(PHOTO_ID)).rejects.toBeInstanceOf(PhotoStorageError);
  });

  test("delete: 버킷의 equipment/<photo_id>를 지운다", async () => {
    const { storage, sent } = createStorage(() => ({ statusCode: 204 }));

    await storage.delete(PHOTO_ID);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: "DELETE",
      path: `/test-bucket/equipment/${PHOTO_ID}`,
    });
  });

  test.each([
    ["put", (storage: PhotoStorage) => storage.put(PHOTO_ID, new Uint8Array(1), "image/png")],
    ["get", (storage: PhotoStorage) => storage.get(PHOTO_ID)],
    ["delete", (storage: PhotoStorage) => storage.delete(PHOTO_ID)],
  ])("%s: R2가 오류를 돌려주면 원인을 담은 PhotoStorageError", async (_name, run) => {
    const { storage } = createStorage(() => ({
      statusCode: 403,
      headers: { "content-type": "application/xml" },
      body: "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>",
    }));

    await expect(run(storage)).rejects.toMatchObject({
      name: "PhotoStorageError",
      cause: expect.objectContaining({ name: "AccessDenied" }),
    });
  });

  test("UUID가 아닌 photo_id로는 요청을 보내지 않는다", async () => {
    const { storage, sent } = createStorage(() => ({ statusCode: 200 }));
    await expect(storage.get("../other")).rejects.toBeInstanceOf(PhotoStorageError);
    await expect(storage.delete("")).rejects.toBeInstanceOf(PhotoStorageError);
    expect(sent).toHaveLength(0);
  });
});
