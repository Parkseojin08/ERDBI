// 장비 사진 크게 보기의 여닫기 규칙. 화면 코드(photo-lightbox-view.tsx)는 사건을 이 함수에 넘기고,
// 결과대로 창을 여닫고 포커스를 옮긴다.

/** 크게 보기를 여닫는 사건. */
export type LightboxEvent =
  /** 상세 화면의 사진 버튼을 눌렀다. */
  | "open"
  /** 오른쪽 위 닫기 버튼을 눌렀다. */
  | "close-button"
  /** 창이 열린 채 Esc를 눌렀다. */
  | "escape"
  /** 사진 밖(어둡게 덮인 배경)을 눌렀다. */
  | "backdrop"
  /** 사진(또는 사진 자리의 대체 문구)을 눌렀다. */
  | "photo";

export interface LightboxChange {
  open: boolean;
  /** 연 직후 닫기 버튼으로 포커스를 옮길지. */
  focusClose: boolean;
  /** 닫은 뒤 원래 사진 버튼으로 포커스를 돌려줄지. */
  focusTrigger: boolean;
}

/** 지금 열림 상태와 사건으로 다음 상태를 정한다. */
export function nextLightbox(open: boolean, event: LightboxEvent): LightboxChange {
  if (event === "open") {
    return open
      ? { open: true, focusClose: false, focusTrigger: false }
      : { open: true, focusClose: true, focusTrigger: false };
  }
  if (!open || event === "photo") return { open, focusClose: false, focusTrigger: false };
  return { open: false, focusClose: false, focusTrigger: true };
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 누른 점이 사진 위인지. 크게 보기의 사진은 화면 90% 칸에 비율을 지켜(contain) 그려지므로,
 * 칸 안이어도 위아래·좌우 빈 자리는 사진 밖으로 본다. 아직 받지 못한 사진(원본 크기 0)은 사진 밖이다.
 */
export function isOnPhoto(
  box: Box,
  natural: { width: number; height: number },
  point: { x: number; y: number },
): boolean {
  if (natural.width <= 0 || natural.height <= 0 || box.width <= 0 || box.height <= 0) return false;
  const scale = Math.min(box.width / natural.width, box.height / natural.height);
  const width = natural.width * scale;
  const height = natural.height * scale;
  const left = box.left + (box.width - width) / 2;
  const top = box.top + (box.height - height) / 2;
  return point.x >= left && point.x <= left + width && point.y >= top && point.y <= top + height;
}

/** 크게 보기 창의 접근 가능한 이름과 문구. */
export const LIGHTBOX_LABEL = "장비 사진 크게 보기";
export const LIGHTBOX_TRIGGER_LABEL = "사진 크게 보기";
export const LIGHTBOX_CLOSE_LABEL = "닫기";
export const LIGHTBOX_LOAD_ERROR =
  "사진을 불러오지 못했습니다. 창을 닫고 잠시 뒤 다시 열어 보세요.";
