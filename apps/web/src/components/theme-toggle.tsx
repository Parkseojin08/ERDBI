import { useState } from "react";
import { applyTheme, nextTheme, readStoredTheme, saveTheme, type Theme } from "../lib/theme.ts";
import styles from "./theme-toggle.module.css";

/** 어두운 화면 켜기·끄기 버튼. 누르면 눌림 상태(aria-pressed)와 "켜짐·꺼짐" 글자가 함께 바뀐다. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => readStoredTheme());
  const isDark = theme === "dark";

  function handleClick() {
    const next = nextTheme(theme);
    applyTheme(document.documentElement, next);
    saveTheme(next);
    setTheme(next);
  }

  return (
    <button type="button" className={styles.toggle} aria-pressed={isDark} onClick={handleClick}>
      <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
      </svg>
      <span>어두운 화면</span>
      <span className={styles.state}>{isDark ? "켜짐" : "꺼짐"}</span>
    </button>
  );
}
