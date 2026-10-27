// 장비 분류 관리(사이드바 관리자 메뉴, /admin/categories). 목록, 추가, 이름 수정, 삭제.
// 같은 이름(category-name-taken)과 사용 중 삭제(category-in-use)는 API가 거부하고 이유를 안내한다.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type RefObject, useRef, useState } from "react";
import { AdminGate } from "../../components/admin-gate.tsx";
import { ConfirmDialog } from "../../components/confirm-dialog/confirm-dialog.tsx";
import { MenuIcon } from "../../components/menu/menu-icon.tsx";
import {
  Page,
  PageBody,
  PageHeader,
  PageNotes,
  pageField,
  Toolbar,
} from "../../components/page/page.tsx";
import controls from "../../components/ui/controls.module.css";
import feedback from "../../components/ui/feedback.module.css";
import layout from "../../components/ui/layout.module.css";
import records from "../../components/ui/records.module.css";
import table from "../../components/ui/table.module.css";
import {
  addCategory,
  CATEGORIES_QUERY_KEY,
  categoryNameMaxLength,
  removeCategory,
  renameCategory,
} from "../../features/categories/categories.ts";
import { api } from "../../lib/api-client.ts";
import type { EquipmentCategory } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";
import styles from "./admin-categories.module.css";

/** 분류가 바뀌면 분류 목록과 장비 조회(분류 이름이 보인다)를 다시 받는다. */
function useRefreshCategories() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: ["equipment"] }),
    ]);
  };
}

/** 장비 분류 관리(관리자, 사이드바 "장비 분류 관리" 메뉴, /admin/categories). */
export function AdminCategoriesPage() {
  return (
    <AdminGate>
      {() => (
        <Page labelledBy="categories-title">
          <CategoryManager />
        </Page>
      )}
    </AdminGate>
  );
}

function CategoryManager() {
  const list = useQuery({
    queryKey: CATEGORIES_QUERY_KEY,
    queryFn: () => api.listCategories(),
    retry: false,
  });
  const addInput = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<EquipmentCategory | null>(null);

  return (
    <>
      <PageHeader
        title="장비 분류 관리"
        titleId="categories-title"
        summary={list.data ? `전체 ${list.data.items.length}개` : undefined}
      />
      <Toolbar>
        <AddCategoryForm inputRef={addInput} onDone={setNotice} />
      </Toolbar>
      <PageBody flush>
        <PageNotes>
          <p className={`${feedback.muted} ${feedback.hint}`}>
            장비 등록·수정에서 고를 분류입니다. 분류가 없는 장비는 미분류로 보입니다.
          </p>
          {notice && (
            <p className={feedback.notice} role="status">
              {notice}
            </p>
          )}
          {list.isPending && <p role="status">분류 목록을 불러오는 중입니다.</p>}
          {list.isError && (
            <>
              <p className={feedback.error} role="alert">
                분류 목록을 불러오지 못했습니다. {describeError(list.error)}
              </p>
              <button
                type="button"
                className={styles.selfStart}
                disabled={list.isFetching}
                aria-busy={list.isFetching}
                onClick={() => {
                  void list.refetch();
                }}
              >
                {list.isFetching ? "불러오는 중" : "다시 불러오기"}
              </button>
            </>
          )}
        </PageNotes>
        {list.data &&
          (list.data.items.length === 0 ? (
            <PageBody>
              <div className={`${records.empty} ${layout.stack} ${styles.emptyBlock}`}>
                <p>아직 분류가 없습니다. 첫 분류를 추가하면 장비 등록·수정에서 고를 수 있습니다.</p>
                <button
                  type="button"
                  className={controls.secondary}
                  onClick={() => {
                    addInput.current?.focus();
                  }}
                >
                  첫 분류 추가하기
                </button>
              </div>
            </PageBody>
          ) : (
            <div className={`${table.wrap} ${styles.tableGap}`}>
              <table className={table.table} aria-label="분류 목록">
                <thead>
                  <tr>
                    <th scope="col">분류 이름</th>
                    <th scope="col" className={`${table.shrink} ${table.num}`}>
                      동작
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((category) => (
                    <CategoryRow
                      key={category.id}
                      category={category}
                      onDone={setNotice}
                      onDelete={() => {
                        setNotice(null);
                        setDeleting(category);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </PageBody>

      <DeleteCategoryDialog
        category={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(name) => {
          setDeleting(null);
          setNotice(`"${name}" 분류를 삭제했습니다.`);
        }}
      />
    </>
  );
}

function AddCategoryForm({
  inputRef,
  onDone,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onDone: (notice: string | null) => void;
}) {
  const refresh = useRefreshCategories();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    onDone(null);
    try {
      const result = await addCategory(api, name);
      if (result.kind === "ok") {
        await refresh();
        setName("");
        onDone(`"${result.category.name}" 분류를 추가했습니다.`);
      } else if (result.kind === "invalid") {
        setError(result.message);
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  return (
    <form className={styles.addForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.addRow}>
        <label className={`${pageField} ${styles.addField}`}>
          새 분류 이름
          <input
            ref={inputRef}
            name="categoryName"
            value={name}
            maxLength={categoryNameMaxLength * 2}
            placeholder="예: 전자기기"
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? "category-add-error" : undefined}
            readOnly={busy}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? "추가하는 중" : "추가"}
        </button>
      </div>
      {error && (
        <span id="category-add-error" className={feedback.fieldError} role="alert">
          {error}
        </span>
      )}
      {message && (
        <p className={feedback.error} role="alert">
          {message}
        </p>
      )}
    </form>
  );
}

function CategoryRow({
  category,
  onDone,
  onDelete,
}: {
  category: EquipmentCategory;
  onDone: (notice: string | null) => void;
  onDelete: () => void;
}) {
  const refresh = useRefreshCategories();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = `category-${category.id}-name`;
  const errorId = `category-${category.id}-error`;

  async function submit() {
    if (busy) return;
    if (name.trim() === category.name) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    onDone(null);
    try {
      const result = await renameCategory(api, category.id, name);
      if (result.kind === "ok") {
        await refresh();
        setEditing(false);
        onDone(`분류 이름을 "${result.category.name}"(으)로 바꿨습니다.`);
      } else if (result.kind === "invalid") {
        setError(result.message);
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <tr>
        <td className={table.primary}>
          <span className={table.titleText}>{category.name}</span>
        </td>
        <td className={`${table.shrink} ${table.end}`}>
          <span className={table.rowActions}>
            <button
              type="button"
              className={controls.ghost}
              aria-label={`${category.name} 이름 수정`}
              onClick={() => {
                setName(category.name);
                setError(null);
                setMessage(null);
                setEditing(true);
              }}
            >
              <MenuIcon name="edit" className={controls.icon} />
              이름 수정
            </button>
            <button
              type="button"
              className={controls.danger}
              aria-label={`${category.name} 삭제`}
              onClick={onDelete}
            >
              삭제
            </button>
          </span>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td colSpan={2} className={`${table.editCell} ${table.primary}`}>
        <form
          className={`${layout.stack} ${styles.editForm}`}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label htmlFor={inputId}>{`"${category.name}"의 새 이름`}</label>
          <input
            id={inputId}
            value={name}
            maxLength={categoryNameMaxLength * 2}
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? errorId : undefined}
            readOnly={busy}
            // 편집을 연 사람이 바로 입력하도록 포커스를 옮긴다.
            // biome-ignore lint/a11y/noAutofocus: 사용자가 누른 "이름 수정"의 결과로 나타난 입력란이다.
            autoFocus
            onChange={(event) => {
              setName(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !busy) setEditing(false);
            }}
          />
          {error && (
            <span id={errorId} className={feedback.fieldError} role="alert">
              {error}
            </span>
          )}
          {message && (
            <p className={feedback.error} role="alert">
              {message}
            </p>
          )}
          <div className={layout.actions}>
            <button type="submit" disabled={busy} aria-busy={busy}>
              {busy ? "저장하는 중" : "저장"}
            </button>
            <button
              type="button"
              className={controls.secondary}
              disabled={busy}
              onClick={() => {
                setEditing(false);
              }}
            >
              취소
            </button>
          </div>
        </form>
      </td>
    </tr>
  );
}

function DeleteCategoryDialog({
  category,
  onClose,
  onDeleted,
}: {
  category: EquipmentCategory | null;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const refresh = useRefreshCategories();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!category || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await removeCategory(api, category.id);
      if (result.kind === "ok") {
        await refresh();
        onDeleted(category.name);
      } else {
        setError(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={category !== null}
      title="분류를 삭제할까요?"
      confirmLabel="삭제"
      busyLabel="삭제하는 중"
      busy={busy}
      error={error}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={() => {
        setError(null);
        onClose();
      }}
    >
      <p>{category ? `"${category.name}" 분류를 삭제합니다. 되돌릴 수 없습니다.` : ""}</p>
      <p>이 분류를 쓰는 장비가 있으면 삭제할 수 없습니다. 장비의 분류를 먼저 바꾸세요.</p>
    </ConfirmDialog>
  );
}
