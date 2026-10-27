import { useState } from "react";
import { MenuIcon } from "@/components/menu/menu-icon.tsx";
import feedback from "@/components/ui/feedback.module.css";
import { photoVersion } from "@/features/equipment/photo-version.ts";
import { equipmentPhotoPath } from "@/lib/api-client.ts";
import styles from "./equipment-photo.module.css";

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

/** 사진을 고르기 전 미리보기 칸 아래의 안내. */
export const EMPTY_PREVIEW_CAPTION = "아래에서 사진을 고르면 이 칸에 미리 보입니다.";

/**
 * 장비 등록·수정의 사진 미리보기 칸. 사진을 고르기 전(src가 null)에는 같은 크기의 빈 칸에 점선 X자와
 * "사진 미리보기"를 보이고, 고르면 그 칸 안에 사진을 비율대로 보인다. 칸 크기가 같아 양식 높이가 바뀌지 않는다.
 * src는 브라우저 안에서 만든 주소(usePhotoPreviewUrl)다. 브라우저가 그리지 못한 파일(사진이 아닌 파일 등)이면
 * 깨진 그림 대신 빈 칸으로 돌아간다. caption은 사진이 있을 때의 안내다(아직 올리지 않음). 거부 안내는 지금처럼
 * 등록·저장 때 API 응답으로 보인다.
 */
export function SelectedPhotoPreview({ src, caption }: { src: string | null; caption: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const shown = src !== null && src !== failedSrc ? src : null;
  return (
    <figure className={styles.preview}>
      <div className={styles.previewFrame}>
        {shown ? (
          <img
            className={styles.previewPhoto}
            src={shown}
            alt="선택한 사진 미리보기"
            onError={() => {
              setFailedSrc(shown);
            }}
          />
        ) : (
          <>
            <svg
              className={styles.previewLines}
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
              focusable="false"
            >
              <line x1="0" y1="0" x2="100" y2="100" vectorEffect="non-scaling-stroke" />
              <line x1="100" y1="0" x2="0" y2="100" vectorEffect="non-scaling-stroke" />
            </svg>
            <span className={styles.previewLabel}>사진 미리보기</span>
          </>
        )}
      </div>
      <figcaption className={`${styles.previewCaption} ${feedback.muted} ${feedback.hint}`}>
        {shown ? caption : EMPTY_PREVIEW_CAPTION}
      </figcaption>
    </figure>
  );
}
