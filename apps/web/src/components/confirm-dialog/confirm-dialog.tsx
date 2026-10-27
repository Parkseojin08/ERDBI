import { type ReactNode, useEffect, useId, useRef } from "react";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import styles from "./confirm-dialog.module.css";

/**
 * 파괴적 행동 전에 묻는 확인 창. 네이티브 <dialog>의 모달을 쓴다.
 * 포커스는 창 안에 갇히고, Esc는 취소이며, 닫으면 브라우저가 연 버튼으로 포커스를 돌려준다.
 * 처음 포커스는 취소 버튼이다(실수로 Enter를 눌러도 지우지 않는다).
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busyLabel,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** 실행 중 확인 버튼 라벨. */
  busyLabel: string;
  busy?: boolean;
  /** 실행이 실패했을 때 창 안에 보일 안내. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Esc. 실행 중이면 닫지 않는다(결과를 보여야 한다).
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className={styles.body}>
        <h2 id={titleId}>{title}</h2>
        <div id={bodyId} className={styles.text}>
          {children}
        </div>
        {error && (
          <p className={feedback.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <button
            ref={cancelRef}
            type="button"
            className={controls.secondary}
            disabled={busy}
            onClick={onCancel}
          >
            취소
          </button>
          <button
            type="button"
            className={controls.danger}
            disabled={busy}
            aria-busy={busy}
            onClick={onConfirm}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
