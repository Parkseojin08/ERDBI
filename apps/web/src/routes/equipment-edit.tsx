import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { AdminGate } from "../components/admin-gate.tsx";
import {
  EquipmentPhoto,
  SelectedPhotoPreview,
} from "../components/equipment-photo/equipment-photo.tsx";
import { Page, PageBody, PageHeader, PageMessage, pageForm } from "../components/page/page.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import { CATEGORIES_QUERY_KEY, UNCATEGORIZED_LABEL } from "../features/categories/categories.ts";
import {
  createEquipment,
  type EditableEquipment,
  type EquipmentFormErrors,
  PHOTO_ACCEPT,
  updateEquipment,
} from "../features/equipment/equipment-form.ts";
import { previewFile, usePhotoPreviewUrl } from "../features/equipment/photo-preview.ts";
import { bumpPhotoVersion } from "../features/equipment/photo-version.ts";
import { api } from "../lib/api-client.ts";
import { equipmentNameMaxLength } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";

const editRoute = getRouteApi("/equipment/$id/edit");

/**
 * 장비 수정(관리자). 장비명·분류를 고치거나 사진을 고르면 교체한다. 사진 삭제는 없다.
 * 등록·수정 모두 장비명 위에 사진 미리보기 칸을 두고(고르기 전에는 빈 칸), 수정은 아래에 현재 사진을 그대로 둔다.
 */
export function EquipmentEditPage() {
  return <AdminGate>{() => <EquipmentEdit />}</AdminGate>;
}

/** 장비 등록(관리자, 사이드바 "장비 등록" 메뉴, /equipment/new). */
export function EquipmentNewPage() {
  return <AdminGate>{() => <EquipmentForm current={null} />}</AdminGate>;
}

function EquipmentEdit() {
  const { id } = editRoute.useParams();
  const detail = useQuery({
    queryKey: ["equipment", "detail", id],
    queryFn: () => api.getEquipment(id),
    retry: false,
  });

  if (detail.isPending) {
    return (
      <PageMessage busy>
        <p role="status">장비를 불러오는 중입니다.</p>
      </PageMessage>
    );
  }
  if (detail.isError) {
    return (
      <PageMessage>
        <p className={feedback.error} role="alert">
          장비를 불러오지 못했습니다. {describeError(detail.error)}
        </p>
        <Link to="/">장비 목록으로</Link>
      </PageMessage>
    );
  }
  return <EquipmentForm current={detail.data} />;
}

/** 장비 등록·수정 양식. current가 null이면 등록이다. */
function EquipmentForm({ current }: { current: EditableEquipment | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(current?.name ?? "");
  // ""은 미분류다. 수정이면 지금 분류에서 시작한다.
  const [categoryId, setCategoryId] = useState(current?.categoryId ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<EquipmentFormErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 같은 파일을 다시 고를 수 있도록 선택 창을 비울 때 바꾸는 값.
  const [fileKey, setFileKey] = useState(0);
  // "고른 사진 취소"를 누르면 버튼이 사라지므로 초점을 새로 그린 파일 선택으로 옮긴다(초점이 문서 처음으로 가지 않게).
  const focusPhotoInput = useRef(false);
  function attachPhotoInput(element: HTMLInputElement | null) {
    if (!element || !focusPhotoInput.current) return;
    focusPhotoInput.current = false;
    element.focus();
  }
  // 고른 사진의 미리보기(브라우저 안 주소). API가 그 사진을 거부했으면 보이지 않는다.
  const previewUrl = usePhotoPreviewUrl(previewFile(photo, errors.photo));

  /** 사진 선택을 바꾼다. 거부 안내는 앞서 고른 파일의 것이므로 함께 지운다. */
  function changePhoto(next: File | null) {
    setPhoto(next);
    setErrors((prev) => (prev.photo ? { ...prev, photo: undefined } : prev));
  }

  const categories = useQuery({
    queryKey: CATEGORIES_QUERY_KEY,
    queryFn: () => api.listCategories(),
    retry: false,
  });
  const categoryItems = categories.data?.items ?? [];
  // 목록이 아직 없거나(불러오는 중·실패) 목록에 없는 지금 분류도 고른 값으로 보이게 한다.
  const currentMissing =
    current?.categoryId && !categoryItems.some((item) => item.id === current.categoryId)
      ? { id: current.categoryId, name: current.categoryName ?? "지금 분류" }
      : null;

  async function submit() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setErrors({});
    try {
      const input = { name, photo, categoryId };
      const result = current
        ? await updateEquipment(api, current, input)
        : await createEquipment(api, input);
      if (result.kind === "ok") {
        if (photo) bumpPhotoVersion(result.equipment.id);
        await queryClient.invalidateQueries({ queryKey: ["equipment"] });
        await navigate({ to: "/equipment/$id", params: { id: result.equipment.id } });
      } else if (result.kind === "invalid") {
        setErrors(result.errors);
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

  const busyLabel = current ? "저장하는 중" : "등록하는 중";

  const form = (
    <>
      <PageHeader title={current ? "장비 수정" : "장비 등록"} titleId="equipment-form-title" />
      <PageBody>
        <form
          className={`${layout.stack} ${pageForm}`}
          onSubmit={handleSubmit}
          noValidate
          aria-labelledby="equipment-form-title"
        >
          <SelectedPhotoPreview
            src={previewUrl}
            caption={
              current
                ? "아직 올리지 않았습니다. 수정 저장을 누르면 현재 사진을 이 사진으로 바꿉니다."
                : "아직 올리지 않았습니다. 등록을 누르면 이 사진을 함께 올립니다."
            }
          />
          <label>
            장비명
            <input
              name="name"
              value={name}
              maxLength={equipmentNameMaxLength * 2}
              aria-invalid={errors.name ? "true" : "false"}
              aria-describedby={errors.name ? "equipment-name-error" : undefined}
              readOnly={busy}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            {errors.name && (
              <span id="equipment-name-error" className={feedback.fieldError} role="alert">
                {errors.name}
              </span>
            )}
          </label>

          <label>
            분류 (선택)
            <select
              name="categoryId"
              value={categoryId}
              aria-describedby="equipment-category-hint"
              onChange={(event) => {
                if (!busy) setCategoryId(event.target.value);
              }}
            >
              <option value="">{UNCATEGORIZED_LABEL}</option>
              {currentMissing && <option value={currentMissing.id}>{currentMissing.name}</option>}
              {categoryItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <span id="equipment-category-hint" className={`${feedback.muted} ${feedback.hint}`}>
              {categories.isPending
                ? "분류 목록을 불러오는 중입니다."
                : categoryItems.length === 0 && !categories.isError
                  ? "등록된 분류가 없습니다. 관리자 메뉴의 장비 분류 관리에서 추가할 수 있습니다."
                  : "고르지 않으면 미분류입니다."}
            </span>
          </label>
          {categories.isError && (
            <div className={layout.actions}>
              <p className={feedback.error} role="alert">
                분류 목록을 불러오지 못했습니다. {describeError(categories.error)}
              </p>
              <button
                type="button"
                className={controls.secondary}
                disabled={categories.isFetching}
                aria-busy={categories.isFetching}
                onClick={() => {
                  void categories.refetch();
                }}
              >
                {categories.isFetching ? "불러오는 중" : "분류 다시 불러오기"}
              </button>
            </div>
          )}

          {current && (
            <div className={layout.stack}>
              <span className={feedback.labelText}>현재 사진</span>
              <EquipmentPhoto
                id={current.id}
                name={current.name}
                hasPhoto={current.hasPhoto}
                size="large"
              />
            </div>
          )}

          {/* 사진 칸: 파일 선택과 "고른 사진 취소"를 한 줄에 둔다. 버튼은 라벨 안에 둘 수 없으므로 라벨은
              htmlFor로 잇고 안내·오류는 aria-describedby로 잇는다. */}
          <div className={layout.labeledField}>
            <label htmlFor="equipment-photo">{current ? "사진 교체 (선택)" : "사진 (선택)"}</label>
            <div className={layout.controlRow}>
              <input
                key={fileKey}
                ref={attachPhotoInput}
                id="equipment-photo"
                type="file"
                name="photo"
                accept={PHOTO_ACCEPT}
                disabled={busy}
                aria-invalid={errors.photo ? "true" : "false"}
                aria-describedby={
                  errors.photo
                    ? "equipment-photo-hint equipment-photo-error"
                    : "equipment-photo-hint"
                }
                onChange={(event) => {
                  changePhoto(event.target.files?.[0] ?? null);
                }}
              />
              {photo && (
                <button
                  type="button"
                  className={controls.secondary}
                  disabled={busy}
                  onClick={() => {
                    changePhoto(null);
                    focusPhotoInput.current = true;
                    setFileKey(fileKey + 1);
                  }}
                >
                  고른 사진 취소
                </button>
              )}
            </div>
            <span id="equipment-photo-hint" className={`${feedback.muted} ${feedback.hint}`}>
              JPEG, PNG, WebP 파일 1장. {current ? "고르지 않으면 사진은 그대로입니다." : ""}
            </span>
            {errors.photo && (
              <span id="equipment-photo-error" className={feedback.fieldError} role="alert">
                {errors.photo}
              </span>
            )}
          </div>

          {errors.form && (
            <p className={feedback.error} role="alert">
              {errors.form}
            </p>
          )}
          {message && (
            <p className={feedback.error} role="alert">
              {message}
            </p>
          )}
          <div className={layout.actions}>
            <button type="submit" disabled={busy} aria-busy={busy}>
              {busy ? busyLabel : current ? "수정 저장" : "등록"}
            </button>
            {current ? (
              <Link to="/equipment/$id" params={{ id: current.id }} className={controls.textLink}>
                취소
              </Link>
            ) : (
              <Link to="/" className={controls.textLink}>
                취소
              </Link>
            )}
          </div>
        </form>
      </PageBody>
    </>
  );

  return <Page labelledBy="equipment-form-title">{form}</Page>;
}
