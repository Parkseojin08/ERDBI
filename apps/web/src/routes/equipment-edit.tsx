import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import {
  createEquipment,
  type EquipmentFormErrors,
  PHOTO_ACCEPT,
  updateEquipment,
} from "../features/equipment/equipment-form.ts";
import { bumpPhotoVersion } from "../features/equipment/photo-version.ts";
import { api } from "../lib/api-client.ts";
import { type Equipment, equipmentNameMaxLength } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";

const editRoute = getRouteApi("/equipment/$id/edit");

/** 장비 등록(관리자). 장비명은 필수, 사진은 선택이다. */
export function EquipmentNewPage() {
  return <RegisteredGate admin>{() => <EquipmentForm current={null} />}</RegisteredGate>;
}

/** 장비 수정(관리자). 장비명을 고치거나 사진을 고르면 교체한다. 사진 삭제는 없다. */
export function EquipmentEditPage() {
  return (
    <RegisteredGate admin>
      {() => {
        return <EquipmentEdit />;
      }}
    </RegisteredGate>
  );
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
      <section className={layout.card}>
        <p>장비를 불러오는 중입니다.</p>
      </section>
    );
  }
  if (detail.isError) {
    return (
      <section className={`${layout.card} ${layout.stack}`}>
        <p className={feedback.error} role="alert">
          장비를 불러오지 못했습니다. {describeError(detail.error)}
        </p>
        <Link to="/">장비 목록으로</Link>
      </section>
    );
  }
  return <EquipmentForm current={detail.data} />;
}

function EquipmentForm({ current }: { current: Equipment | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(current?.name ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<EquipmentFormErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 같은 파일을 다시 고를 수 있도록 선택 창을 비울 때 바꾸는 값.
  const [fileKey, setFileKey] = useState(0);

  async function submit() {
    setBusy(true);
    setMessage(null);
    setErrors({});
    try {
      const input = { name, photo };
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

  return (
    <section className={layout.card}>
      <h1>{current ? "장비 수정" : "장비 등록"}</h1>
      <form className={layout.stack} onSubmit={handleSubmit} noValidate>
        <label>
          장비명
          <input
            name="name"
            value={name}
            maxLength={equipmentNameMaxLength * 2}
            aria-invalid={errors.name ? "true" : "false"}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {errors.name && (
            <span className={feedback.fieldError} role="alert">
              {errors.name}
            </span>
          )}
        </label>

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

        <label>
          {current ? "사진 교체 (선택)" : "사진 (선택)"}
          <input
            key={fileKey}
            type="file"
            name="photo"
            accept={PHOTO_ACCEPT}
            disabled={busy}
            aria-invalid={errors.photo ? "true" : "false"}
            onChange={(event) => {
              setPhoto(event.target.files?.[0] ?? null);
            }}
          />
          <span className={`${feedback.muted} ${feedback.hint}`}>
            JPEG, PNG, WebP 파일 1장. {current ? "고르지 않으면 사진은 그대로입니다." : ""}
          </span>
          {errors.photo && (
            <span className={feedback.fieldError} role="alert">
              {errors.photo}
            </span>
          )}
        </label>
        {photo && (
          <button
            type="button"
            className={controls.secondary}
            disabled={busy}
            onClick={() => {
              setPhoto(null);
              setFileKey(fileKey + 1);
            }}
          >
            고른 사진 취소
          </button>
        )}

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
            {current ? "수정 저장" : "등록"}
          </button>
          <Link to="/">취소</Link>
        </div>
      </form>
    </section>
  );
}
