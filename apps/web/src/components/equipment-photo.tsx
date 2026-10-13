import { photoVersion } from "../features/equipment/photo-version.ts";
import { equipmentPhotoPath } from "../lib/api-client.ts";

/** 장비 사진. 사진이 없으면 안내 칸을 보인다. 사진은 API에서 받고 R2에는 직접 접근하지 않는다. */
export function EquipmentPhoto({
  id,
  name,
  hasPhoto,
  size = "small",
}: {
  id: string;
  name: string;
  hasPhoto: boolean;
  size?: "small" | "large";
}) {
  const className = `photo photo-${size}`;
  if (!hasPhoto) {
    return <div className={`${className} photo-empty`}>사진 없음</div>;
  }
  const version = photoVersion(id);
  const src = version === 0 ? equipmentPhotoPath(id) : `${equipmentPhotoPath(id)}?v=${version}`;
  return <img className={className} src={src} alt={`${name} 사진`} />;
}
