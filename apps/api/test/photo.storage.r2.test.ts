// 장비 사진 저장소를 실제 R2에서 확인한다(구현 계획 4.3). 개발용 버킷(R2_BUCKET)을 함께 쓰므로
// 시험 객체는 구분되는 키 equipment/00000000-0000-7000-8000-<12자리>에 두고 자기가 쓴 객체만 지운다.
// 실제 photo_id(UUID v7)는 앞 48비트가 현재 시각이라 이 키와 겹치지 않는다.
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, test } from "vitest";
import { PhotoStorage } from "../src/infra/r2/photo/photo.storage.ts";
import { createR2Client } from "../src/infra/r2/r2.client.ts";
import { loadTestConfig } from "./support.ts";

/** 시험용 photo_id: 시각 0인 UUID v7 꼴 */
function testPhotoId(): string {
  return `00000000-0000-7000-8000-${randomBytes(6).toString("hex")}`;
}

describe("PhotoStorage (R2)", () => {
  const config = loadTestConfig();
  const client = createR2Client(config.r2);
  const storage = new PhotoStorage(client, config);
  const written: string[] = [];

  afterAll(async () => {
    await Promise.all(written.map((photoId) => storage.delete(photoId)));
    client.destroy();
  });

  test("저장한 내용과 Content-Type을 그대로 읽는다", async () => {
    const photoId = testPhotoId();
    written.push(photoId);
    const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    await storage.put(photoId, bytes, "image/png");

    const photo = await storage.get(photoId);
    expect(photo?.contentType).toBe("image/png");
    expect(Array.from(photo?.bytes ?? [])).toEqual(Array.from(bytes));
  });

  test("없는 객체는 null", async () => {
    expect(await storage.get(testPhotoId())).toBeNull();
  });

  test("지운 객체는 null이고, 없는 객체를 지워도 실패하지 않는다", async () => {
    const photoId = testPhotoId();
    written.push(photoId);
    await storage.put(photoId, Uint8Array.from([0xff, 0xd8, 0xff]), "image/jpeg");

    await storage.delete(photoId);

    expect(await storage.get(photoId)).toBeNull();
    await expect(storage.delete(photoId)).resolves.toBeUndefined();
  });
});
