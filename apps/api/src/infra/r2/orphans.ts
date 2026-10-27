// 고아 객체 고르기(구현 계획 4.3). equipment/ 아래 객체 중 equipment.photo_id가 가리키지 않는 것이다.
// 생기는 경우: 이전 객체 삭제 실패, 새 객체 저장 뒤 DB 갱신 실패, db:reset.
// 업로드 중인 객체(저장했지만 DB 갱신 전)를 지우지 않도록 일정 시간이 지난 것만 고른다.
import { PHOTO_KEY_PREFIX } from "./photo/photo.key.ts";

export interface ListedObject {
  readonly key: string;
  readonly lastModified: Date;
}

export interface OrphanCriteria {
  /** DB의 equipment.photo_id 전체 */
  readonly referencedPhotoIds: ReadonlySet<string>;
  /** 기준 시각 */
  readonly now: Date;
  /** 마지막 수정 뒤 이 시간이 지난 객체만 고른다(밀리초) */
  readonly minAgeMs: number;
}

/** 지워도 되는 객체의 키. equipment/ 밖의 키는 건드리지 않는다. */
export function selectOrphans(
  objects: readonly ListedObject[],
  criteria: OrphanCriteria,
): string[] {
  const cutoff = criteria.now.getTime() - criteria.minAgeMs;
  return objects
    .filter(
      ({ key, lastModified }) =>
        key.startsWith(PHOTO_KEY_PREFIX) &&
        !criteria.referencedPhotoIds.has(key.slice(PHOTO_KEY_PREFIX.length)) &&
        lastModified.getTime() <= cutoff,
    )
    .map(({ key }) => key);
}
