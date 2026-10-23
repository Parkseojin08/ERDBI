// 본문 공통 틀. 넓은 흰 면(Page) 안에 페이지 머리(PageHeader), 도구 줄(Toolbar), 본문(PageBody)을 차례로 둔다.
// 관리자 페이지처럼 한 면 안에 항목이 들어가면 PageHeader의 level을 2로 낮춰 절 머리로 쓴다.
import type { ReactNode } from "react";
import styles from "./page.module.css";

/** 바탕 위에 바로 놓이는 넓은 면. 화면마다 하나다. */
export function Page({
  children,
  labelledBy,
  busy,
}: {
  children: ReactNode;
  labelledBy?: string;
  busy?: boolean;
}) {
  return (
    <section className={styles.page} aria-labelledby={labelledBy} aria-busy={busy || undefined}>
      {children}
    </section>
  );
}

/** 페이지 머리. 왼쪽에 제목과 작은 요약, 오른쪽(aside)에 검색·선택 상자를 둔다. */
export function PageHeader({
  title,
  titleId,
  summary,
  aside,
  level = 1,
}: {
  title: ReactNode;
  titleId?: string;
  summary?: ReactNode;
  aside?: ReactNode;
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className={styles.header}>
      <div className={styles.heading}>
        <Heading id={titleId} className={level === 1 ? styles.title : styles.subtitle}>
          {title}
        </Heading>
        {summary !== undefined && summary !== null && (
          <span className={styles.summary}>{summary}</span>
        )}
      </div>
      {aside && <div className={styles.aside}>{aside}</div>}
    </div>
  );
}

/** 도구 줄. 왼쪽에 동작 버튼, end에 오른쪽 끝 컨트롤(정렬·선택 등)을 둔다.
 * 화살표 키 이동을 따로 만들지 않으므로 role="toolbar"는 쓰지 않고, 안의 컨트롤은 Tab으로 차례로 간다. */
export function Toolbar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return (
    <div className={styles.toolbar}>
      {children}
      {end && <div className={styles.toolbarEnd}>{end}</div>}
    </div>
  );
}

/** 도구 줄 안의 세로 구분선(장식). */
export function ToolbarSeparator() {
  return <span className={styles.separator} aria-hidden="true" />;
}

/** 본문. flush면 목록 표가 면의 좌우 끝까지 닿게 여백을 두지 않는다. */
export function PageBody({ children, flush = false }: { children: ReactNode; flush?: boolean }) {
  return <div className={flush ? `${styles.body} ${styles.flush}` : styles.body}>{children}</div>;
}

/** 표 위의 안내·오류 자리(flush 본문 안에서 여백을 준다). */
export function PageNotes({ children }: { children: ReactNode }) {
  return <div className={styles.notes}>{children}</div>;
}

/** 본문 안의 절. tone이 danger면 위험 절(회원 탈퇴 등)로 구분한다. */
export function PageSection({
  title,
  titleId,
  children,
  tone,
  level = 2,
}: {
  title: ReactNode;
  titleId: string;
  children: ReactNode;
  tone?: "danger";
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section
      className={tone === "danger" ? `${styles.section} ${styles.danger}` : styles.section}
      aria-labelledby={titleId}
    >
      <Heading id={titleId} className={styles.subtitle}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

/** 면 아래 끝(쪽 번호). */
export function PageFooter({ children }: { children: ReactNode }) {
  return <div className={styles.footer}>{children}</div>;
}

/** 머리·도구 줄 안에서 라벨과 상자를 한 줄로 두는 클래스. */
export const pageField = styles.field;
/** 입력 양식의 최대 폭 클래스. */
export const pageForm = styles.form;

/** 불러오는 중·오류처럼 본문 한 칸만 있는 화면. */
export function PageMessage({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return (
    <Page busy={busy}>
      <PageBody>{children}</PageBody>
    </Page>
  );
}
