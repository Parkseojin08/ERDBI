// 좁은 화면(768px 미만)에서 사이드바를 서랍으로 열고 닫는 규칙.
// 화면 코드(root-layout.tsx)는 사건을 이 함수에 넘기고, 결과대로 열림 상태와 포커스를 바꾼다.

/** 서랍을 여닫는 사건. */
export type DrawerEvent =
  /** 상단 바의 메뉴 버튼을 눌렀다. */
  | "toggle"
  /** 서랍이 열린 채 Esc를 눌렀다. */
  | "escape"
  /** 서랍 바깥(덮개)을 눌렀다. */
  | "outside"
  /** 서랍 안의 메뉴를 골랐다. */
  | "select"
  /** 서랍 안의 닫기 버튼을 눌렀다(서랍이 상단 바의 메뉴 버튼을 덮으므로 서랍 안에 따로 둔다). */
  | "close"
  /** Tab 등으로 포커스가 서랍과 메뉴 버튼 밖으로 나갔다. */
  | "focus-left"
  /** 화면이 넓어져(768px 이상) 사이드바가 늘 보이게 됐다. */
  | "wide";

export interface DrawerChange {
  open: boolean;
  /** 서랍을 연 직후 메뉴 안 첫 항목으로 포커스를 옮길지. */
  focusMenu: boolean;
  /** 서랍을 닫은 뒤 메뉴 버튼으로 포커스를 돌려줄지. */
  focusButton: boolean;
}

const unchanged = (open: boolean): DrawerChange => ({
  open,
  focusMenu: false,
  focusButton: false,
});

/** 지금 열림 상태와 사건으로 다음 상태를 정한다. */
export function nextDrawer(open: boolean, event: DrawerEvent): DrawerChange {
  if (event === "toggle") {
    return open
      ? { open: false, focusMenu: false, focusButton: true }
      : { open: true, focusMenu: true, focusButton: false };
  }
  if (!open) return unchanged(false);
  // Esc·바깥 누름·메뉴 선택·닫기 버튼은 서랍만 쓰던 포커스를 메뉴 버튼으로 돌려준다.
  if (event === "escape" || event === "outside" || event === "select" || event === "close") {
    return { open: false, focusMenu: false, focusButton: true };
  }
  // 사용자가 포커스를 다른 곳으로 옮겼거나(focus-left) 화면이 넓어졌으면(wide) 포커스는 그대로 둔다.
  return unchanged(false);
}

/** 넓은 화면(사이드바가 늘 보이는 폭)의 미디어 쿼리. CSS의 기준 폭과 같다. */
export const WIDE_MEDIA_QUERY = "(min-width: 768px)";
