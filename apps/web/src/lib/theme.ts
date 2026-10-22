// 화면 테마(밝은 화면·어두운 화면). 기본은 밝은 화면이고 OS 설정과 무관하다.
// 선택은 <html>의 data-theme 속성으로 적용하고, 저장소(localStorage)에 한 줄로 남긴다.
// 저장소 접근은 실패할 수 있으므로(개인 창, 차단된 사이트 데이터) 모두 감싸고, 실패하면 밝은 화면으로 동작한다.

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "erbdi-theme";
export const DEFAULT_THEME: Theme = "light";

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeTarget {
  setAttribute(name: string, value: string): void;
}

/** 저장된 값을 테마로 바꾼다. 모르는 값이거나 없으면 기본(밝은 화면)이다. */
export function parseTheme(value: unknown): Theme {
  return value === "dark" ? "dark" : DEFAULT_THEME;
}

/** 브라우저의 localStorage를 얻는다. 접근 자체가 막혀 있으면 null이다. */
export function browserThemeStorage(): ThemeStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** 저장된 테마를 읽는다. 읽기가 실패하면 기본 테마를 쓴다. */
export function readStoredTheme(storage: ThemeStorage | null = browserThemeStorage()): Theme {
  try {
    return parseTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** 테마를 저장한다. 저장이 실패해도 화면은 그대로 동작하므로 예외를 던지지 않고 성공 여부만 돌려준다. */
export function saveTheme(
  theme: Theme,
  storage: ThemeStorage | null = browserThemeStorage(),
): boolean {
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
    return storage !== null;
  } catch {
    return false;
  }
}

/** 문서 요소에 테마를 건다. 토큰 값은 styles.css가 data-theme 속성으로 바꾼다. */
export function applyTheme(target: ThemeTarget, theme: Theme): void {
  target.setAttribute("data-theme", theme);
}

/** 버튼을 한 번 누르면 바뀌는 다음 테마. */
export function nextTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}
