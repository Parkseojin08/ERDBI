import { describe, expect, test } from "vitest";
import { detectPhotoType, inspectPhoto, newPhotoId } from "./photo.ts";

function bytes(head: readonly number[], length = 64): Uint8Array {
  const data = new Uint8Array(length);
  data.set(head);
  return data;
}

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const PDF = [0x25, 0x50, 0x44, 0x46];
// RIFF 컨테이너지만 WebP가 아닌 것(WAVE)
const WAV = [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45];

describe("detectPhotoType", () => {
  test.each([
    ["JPEG", JPEG, "image/jpeg"],
    ["PNG", PNG, "image/png"],
    ["WebP", WEBP, "image/webp"],
  ])("%s", (_name, head, expected) => {
    expect(detectPhotoType(bytes(head))).toBe(expected);
  });

  test.each([
    ["GIF", GIF],
    ["PDF", PDF],
    ["RIFF지만 WebP 아님", WAV],
    ["SVG(텍스트)", [...new TextEncoder().encode("<svg xmlns=")]],
    ["0으로 채운 파일", []],
  ])("%s: null", (_name, head) => {
    expect(detectPhotoType(bytes(head))).toBeNull();
  });

  test("시그니처보다 짧은 파일은 null", () => {
    expect(detectPhotoType(Uint8Array.from(PNG.slice(0, 7)))).toBeNull();
    expect(detectPhotoType(Uint8Array.from(WEBP.slice(0, 11)))).toBeNull();
    expect(detectPhotoType(Uint8Array.from([0xff, 0xd8]))).toBeNull();
  });
});

describe("inspectPhoto", () => {
  test("허용 형식이고 상한 이하면 통과하고 판단한 형식을 돌려준다", () => {
    const data = bytes(PNG, 100);
    expect(inspectPhoto(data, 100)).toEqual({
      ok: true,
      photo: { bytes: data, contentType: "image/png" },
    });
  });

  test("상한과 같은 크기는 통과, 1바이트 넘으면 too-large", () => {
    expect(inspectPhoto(bytes(JPEG, 5_242_880), 5_242_880).ok).toBe(true);
    expect(inspectPhoto(bytes(JPEG, 5_242_881), 5_242_880)).toEqual({
      ok: false,
      reason: "too-large",
    });
  });

  test("빈 파일은 empty", () => {
    expect(inspectPhoto(new Uint8Array(0), 100)).toEqual({ ok: false, reason: "empty" });
  });

  test("허용 외 형식은 unsupported-type", () => {
    expect(inspectPhoto(bytes(GIF), 100)).toEqual({ ok: false, reason: "unsupported-type" });
  });

  test("크기 초과를 형식보다 먼저 본다", () => {
    expect(inspectPhoto(bytes(GIF, 200), 100)).toEqual({ ok: false, reason: "too-large" });
  });
});

describe("newPhotoId", () => {
  test("UUID v7(소문자)이고 매번 다르다", () => {
    const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const first = newPhotoId();
    expect(first).toMatch(pattern);
    expect(newPhotoId()).not.toBe(first);
  });
});
