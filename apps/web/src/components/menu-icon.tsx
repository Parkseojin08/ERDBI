import type { MenuIconName } from "./menu.ts";

// 메뉴·도구 줄 아이콘. 선 굵기 2의 24px 격자 선 아이콘(lucide 모양)이고 색은 글자색(currentColor)을 따른다.
// 글자와 함께 쓰는 장식이라 보조 기술에는 숨긴다.

export type IconName =
  | MenuIconName
  | "menu"
  | "close"
  | "plus"
  | "search"
  | "edit"
  | "back"
  | "refresh"
  | "first"
  | "prev"
  | "next"
  | "last"
  | "photo-off";

const paths: Record<IconName, string[]> = {
  equipment: [
    "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z",
    "M12 22V12",
    "m3.3 7 7.7 4.73a2 2 0 0 0 2 0L20.7 7",
    "m7.5 4.27 9 5.15",
  ],
  requests: [
    "M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
    "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
    "M12 11h4",
    "M12 16h4",
    "M8 11h.01",
    "M8 16h.01",
  ],
  profile: ["M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8z", "M20 21a8 8 0 0 0-16 0"],
  admin: [
    "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    "m9 12 2 2 4-4",
  ],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  close: ["M18 6 6 18", "M6 6l12 12"],
  plus: ["M5 12h14", "M12 5v14"],
  search: ["m21 21-4.34-4.34", "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z"],
  edit: [
    "M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z",
    "m15 5 4 4",
  ],
  back: ["m12 19-7-7 7-7", "M19 12H5"],
  refresh: [
    "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
    "M21 3v5h-5",
    "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
    "M8 16H3v5",
  ],
  first: ["m11 17-5-5 5-5", "m18 17-5-5 5-5"],
  prev: ["m15 18-6-6 6-6"],
  next: ["m9 18 6-6-6-6"],
  last: ["m6 17 5-5-5-5", "m13 17 5-5-5-5"],
  "photo-off": [
    "M10.41 10.41a2 2 0 1 1-2.83-2.83",
    "M13.5 13.5 6 21",
    "M18 12l3 3",
    "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.41-.59",
    "M21 15V5a2 2 0 0 0-2-2H9",
    "m2 2 20 20",
  ],
};

export function MenuIcon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
