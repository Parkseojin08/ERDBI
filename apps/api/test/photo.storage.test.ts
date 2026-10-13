// 장비 사진 저장소를 실제 R2에서 확인한다(구현 계획 4.3). 개발용 사진과 섞이지 않게 시험 버킷에서만 돈다:
// R2_BUCKET 이름이 -test로 끝날 때만 실행하고, 아니면 건너뛴다.
// 실행: R2_BUCKET=erbdi-photos-test npm run test:integration -w @erbdi/api
import { afterAll, describe, expect, test } from "vitest";
import { newPhotoId } from "../src/equipment/photo.ts";
import { PhotoStorage } from "../src/infra/r2/photo.storage.ts";
import { createR2Client } from "../src/infra/r2/r2.client.ts";
import { loadTestConfig } from "./support.ts";

const bucket = process.env.R2_BUCKET ?? "";

describe.skipIf(!bucket.endsWith("-test"))("PhotoStorage (R2 시험 버킷)", () => {
  const config = loadTestConfig();
  const client = createR2Client(config.r2);
  const storage = new PhotoStorage(client, config);
  const written: string[] = [];

  afterAll(async () => {
    await Promise.all(written.map((photoId) => storage.delete(photoId)));
    client.destroy();
  });

  test("저장한 내용과 Content-Type을 그대로 읽는다", async () => {
    const photoId = newPhotoId();
    written.push(photoId);
    const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    await storage.put(photoId, bytes, "image/png");

    const photo = await storage.get(photoId);
    expect(photo?.contentType).toBe("image/png");
    expect(Array.from(photo?.bytes ?? [])).toEqual(Array.from(bytes));
  });

  test("없는 객체는 null", async () => {
    expect(await storage.get(newPhotoId())).toBeNull();
  });

  test("지운 객체는 null이고, 없는 객체를 지워도 실패하지 않는다", async () => {
    const photoId = newPhotoId();
    written.push(photoId);
    await storage.put(photoId, Uint8Array.from([0xff, 0xd8, 0xff]), "image/jpeg");

    await storage.delete(photoId);

    expect(await storage.get(photoId)).toBeNull();
    await expect(storage.delete(photoId)).resolves.toBeUndefined();
  });
});
