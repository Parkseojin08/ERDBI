import { photoVersion } from "../features/equipment/photo-version.ts";
import { equipmentPhotoPath } from "../lib/api-client.ts";
import styles from "./equipment-photo.module.css";
import { MenuIcon } from "./menu-icon.tsx";
import feedback from "./ui/feedback.module.css";

const sizeClasses = { thumb: styles.thumb, small: styles.small, large: styles.large };

/** 장비 사진 주소. 사진을 바꾼 장비는 번호를 붙여 새로 받는다. 크게 보기도 같은 주소를 쓴다(API 사진 경로는 하나다). */
export function equipmentPhotoSrc(id: string): string {
  const version = photoVersion(id);
  return version === 0 ? equipmentPhotoPath(id) : `${equipmentPhotoPath(id)}?v=${version}`;
}

/**
 * 장비 사진. 사진이 없으면 안내 칸을 보인다. 사진은 API에서 받고 R2에는 직접 접근하지 않는다.
 * thumb(목록 행)는 칸이 작아 "사진 없음"을 아이콘으로 보이고 글자는 보조 기술에 남긴다.
 */
export function EquipmentPhoto({
  id,
  name,
  hasPhoto,
  size = "small",
}: {
  id: string;
  name: string;
  hasPhoto: boolean;
  size?: "thumb" | "small" | "large";
}) {
  const sizeClass = sizeClasses[size];
  if (!hasPhoto) {
    if (size === "thumb") {
      return (
        <div className={`${styles.photo} ${sizeClass} ${styles.empty}`} title="사진 없음">
          <MenuIcon name="photo-off" className={styles.emptyIcon} />
          <span className={feedback.srOnly}>사진 없음</span>
        </div>
      );
    }
    return <div className={`${styles.photo} ${sizeClass} ${styles.empty}`}>사진 없음</div>;
  }
  const src = equipmentPhotoSrc(id);
  // 목록 행 사진(thumb)은 화면에 들어올 때 받고 디코딩이 화면 그리기를 막지 않게 한다. 상세의 큰 사진은 바로 받는다.
  const lazy = size === "thumb" ? ({ loading: "lazy", decoding: "async" } as const) : {};
  return (
    <img className={`${styles.photo} ${sizeClass}`} src={src} alt={`${name} 사진`} {...lazy} />
  );
}
