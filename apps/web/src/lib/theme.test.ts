import { describe, expect, test } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME,
  nextTheme,
  parseTheme,
  readStoredTheme,
  saveTheme,
  THEME_STORAGE_KEY,
  type ThemeStorage,
} from "./theme.ts";

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const throwingStorage: ThemeStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("화면 테마 기본값", () => {
  test("기본 테마는 밝은 화면이다", () => {
    expect(DEFAULT_THEME).toBe("light");
  });

  test("저장된 값이 없으면 밝은 화면이다", () => {
    expect(readStoredTheme(memoryStorage())).toBe("light");
  });

  test("저장소가 없으면(null) 밝은 화면이다", () => {
    expect(readStoredTheme(null)).toBe("light");
  });

  test("읽기가 실패하면 밝은 화면이다", () => {
    expect(readStoredTheme(throwingStorage)).toBe("light");
  });

  test("모르는 값이나 빈 값은 밝은 화면이다", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("DARK")).toBe("light");
    expect(parseTheme("")).toBe("light");
    expect(parseTheme(null)).toBe("light");
    expect(parseTheme(undefined)).toBe("light");
    expect(parseTheme(1)).toBe("light");
  });

  test("OS 설정과 무관하게 저장 값만 따른다", () => {
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: "light" }))).toBe("light");
  });
});

describe("화면 테마 전환과 저장", () => {
  test("버튼을 누를 때마다 밝은 화면과 어두운 화면이 번갈아 바뀐다", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme(nextTheme("light"))).toBe("light");
  });

  test("저장하면 다음 읽기에서 같은 테마가 나온다", () => {
    const storage = memoryStorage();
    expect(saveTheme("dark", storage)).toBe(true);
    expect(storage.data[THEME_STORAGE_KEY]).toBe("dark");
    expect(readStoredTheme(storage)).toBe("dark");
    saveTheme("light", storage);
    expect(readStoredTheme(storage)).toBe("light");
  });

  test("저장이 실패해도 예외를 던지지 않고 실패를 알린다", () => {
    expect(() => saveTheme("dark", throwingStorage)).not.toThrow();
    expect(saveTheme("dark", throwingStorage)).toBe(false);
  });

  test("저장소가 없으면 저장하지 않고 실패를 알린다", () => {
    expect(saveTheme("dark", null)).toBe(false);
  });

  test("저장이 실패해도 전환 값은 그대로 계산된다", () => {
    const next = nextTheme("light");
    saveTheme(next, throwingStorage);
    expect(next).toBe("dark");
  });
});

describe("화면 테마 적용", () => {
  test("문서 요소의 data-theme 속성을 바꾼다", () => {
    const attributes: Record<string, string> = {};
    const target = {
      setAttribute: (name: string, value: string) => {
        attributes[name] = value;
      },
    };
    applyTheme(target, "dark");
    expect(attributes["data-theme"]).toBe("dark");
    applyTheme(target, "light");
    expect(attributes["data-theme"]).toBe("light");
  });
});
