// 장비 사진의 R2 객체 키(구현 계획 4.3): equipment/<photo_id>. 접두사는 이것 하나다.
// 데코레이터가 없는 파일이라 개발자 실행 스크립트(r2:cleanup)도 그대로 가져다 쓴다.

/** 장비 사진의 키 접두사 */
export const PHOTO_KEY_PREFIX = "equipment/";

/** R2 요청이 실패했다(연결, 권한, 응답 형식). 원인은 cause에 둔다. */
export class PhotoStorageError extends Error {
  override readonly name = "PhotoStorageError";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** photo_id(UUID, 소문자)로 객체 키를 만든다. UUID가 아니면 키를 만들지 않는다. */
export function photoKey(photoId: string): string {
  if (!UUID_PATTERN.test(photoId)) {
    throw new PhotoStorageError("photo_id가 UUID 형식이 아니다");
  }
  return `${PHOTO_KEY_PREFIX}${photoId}`;
}
