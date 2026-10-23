import { photoVersion } from "../features/equipment/photo-version.ts";
import { equipmentPhotoPath } from "../lib/api-client.ts";
import styles from "./equipment-photo.module.css";
import { MenuIcon } from "./menu-icon.tsx";
import feedback from "./ui/feedback.module.css";

const sizeClasses = { thumb: styles.thumb, small: styles.small, large: styles.large };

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
  const version = photoVersion(id);
  const src = version === 0 ? equipmentPhotoPath(id) : `${equipmentPhotoPath(id)}?v=${version}`;
  return <img className={`${styles.photo} ${sizeClass}`} src={src} alt={`${name} 사진`} />;
}
