// 사진을 바꾼 장비의 사진 주소를 새로 받게 하는 번호. 같은 주소의 사진을 브라우저가 이 문서 안에서
// 다시 쓰지 않게 한다(API 응답은 no-store이지만 이미 그려진 같은 주소의 이미지는 재사용될 수 있다).

const versions = new Map<string, number>();

export function photoVersion(id: string): number {
  return versions.get(id) ?? 0;
}

/** 사진을 바꾼 뒤 부른다. */
export function bumpPhotoVersion(id: string): void {
  versions.set(id, Date.now());
}
