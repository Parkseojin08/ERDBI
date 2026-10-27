import { MenuIcon } from "@/components/menu/menu-icon.tsx";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import { lastPage, pageWindow } from "@/lib/pagination.ts";
import styles from "./pager.module.css";

/** 쪽 이동(처음, 이전, 쪽 번호, 다음, 끝). 쪽 번호는 1부터다. 현재 쪽은 aria-current로 알린다. */
export function Pager({
  page,
  size,
  total,
  onPage,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const last = lastPage(total, size);
  const numbers = pageWindow(page, last);
  const button = (
    label: string,
    target: number,
    disabled: boolean,
    icon: "first" | "prev" | "next" | "last",
  ) => (
    <button
      type="button"
      className={`${controls.ghost} ${styles.step}`}
      disabled={disabled}
      onClick={() => {
        onPage(target);
      }}
    >
      {(icon === "first" || icon === "prev") && <MenuIcon name={icon} className={controls.icon} />}
      {label}
      {(icon === "next" || icon === "last") && <MenuIcon name={icon} className={controls.icon} />}
    </button>
  );
  return (
    <nav className={styles.pager} aria-label="쪽 이동">
      <div className={styles.controls}>
        {button("처음", 1, page <= 1, "first")}
        {button("이전", page - 1, page <= 1, "prev")}
        <ul className={styles.numbers}>
          {numbers.map((number) => (
            <li key={number}>
              <button
                type="button"
                className={number === page ? styles.current : `${controls.ghost} ${styles.number}`}
                aria-current={number === page ? "page" : undefined}
                aria-label={`${number}쪽`}
                onClick={() => {
                  if (number !== page) onPage(number);
                }}
              >
                {number}
              </button>
            </li>
          ))}
        </ul>
        {button("다음", page + 1, page >= last, "next")}
        {button("끝", last, page >= last, "last")}
      </div>
      <span className={`${feedback.muted} ${styles.status}`}>
        {page} / {last}쪽 (전체 {total}건)
      </span>
    </nav>
  );
}
