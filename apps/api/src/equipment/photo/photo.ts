// 장비 사진 형식·크기 검사(백엔드 API 설계 4절 장비 사진): JPEG·PNG·WebP, 크기 상한은 설정값.
// 형식은 요청이 적어 보낸 Content-Type·파일 이름이 아니라 파일 앞부분(시그니처)으로 판단한다.
// 판단한 형식을 R2에 Content-Type으로 저장하고 조회 응답에 쓴다(구현 계획 4.3).
import { randomUUIDv7 } from "node:crypto";

export const PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];

/** 검사를 통과한 사진. inspectPhoto로만 만든다. */
export interface ValidPhoto {
  readonly bytes: Uint8Array;
  readonly contentType: PhotoContentType;
}

/** 거부 이유: 빈 파일 / 크기 상한 초과 / 허용 외 형식 */
export type PhotoRejection = "empty" | "too-large" | "unsupported-type";

export type PhotoInspection =
  | { readonly ok: true; readonly photo: ValidPhoto }
  | { readonly ok: false; readonly reason: PhotoRejection };

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return (
    bytes.length >= offset + signature.length &&
    signature.every((byte, index) => bytes[offset + index] === byte)
  );
}

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

/** 파일 시그니처로 형식을 판단한다. 세 형식이 아니면 null. */
export function detectPhotoType(bytes: Uint8Array): PhotoContentType | null {
  if (startsWith(bytes, JPEG)) {
    return "image/jpeg";
  }
  if (startsWith(bytes, PNG)) {
    return "image/png";
  }
  // WebP: "RIFF" + 크기 4바이트 + "WEBP"
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
    return "image/webp";
  }
  return null;
}

/** 사진을 검사한다. 크기는 상한과 같으면 통과, 넘으면 거부다. */
export function inspectPhoto(bytes: Uint8Array, maxBytes: number): PhotoInspection {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: "empty" };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, reason: "too-large" };
  }
  const contentType = detectPhotoType(bytes);
  if (contentType === null) {
    return { ok: false, reason: "unsupported-type" };
  }
  return { ok: true, photo: { bytes, contentType } };
}

/** 새 사진 식별자(UUID v7). equipment.photo_id와 R2 객체 키에 같은 값을 쓴다. */
export function newPhotoId(): string {
  return randomUUIDv7();
}
