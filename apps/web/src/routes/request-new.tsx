import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { submitRequest } from "../features/requests/request-form.ts";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";

const route = getRouteApi("/requests/new");

/** 신청 등록. 대상 장비는 주소의 equipmentId로 받고, 사유를 입력한다. */
export function RequestNewPage() {
  return <RegisteredGate>{() => <RequestNew />}</RegisteredGate>;
}

function RequestNew() {
  const { equipmentId } = route.useSearch();

  if (!equipmentId) {
    return (
      <section className="card stack">
        <h1>신청</h1>
        <p>신청할 장비를 장비 목록에서 고르세요.</p>
        <Link to="/">장비 목록으로</Link>
      </section>
    );
  }
  return <RequestForm equipmentId={equipmentId} />;
}

function RequestForm({ equipmentId }: { equipmentId: string }) {
  const queryClient = useQueryClient();
  const equipment = useQuery({
    queryKey: ["equipment", "detail", equipmentId],
    queryFn: () => api.getEquipment(equipmentId),
    retry: false,
  });
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setMessage(null);
    setReasonError(null);
    try {
      const result = await submitRequest(api, { equipmentId, reason });
      if (result.kind === "ok") {
        await queryClient.invalidateQueries({ queryKey: ["requests"] });
        setReason("");
        setDone(true);
      } else if (result.kind === "invalid") {
        setReasonError(result.reason);
      } else if (result.kind === "not-found") {
        setMessage("대상 장비를 찾을 수 없습니다. 장비 목록에서 다시 고르세요.");
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    void submit();
  }

  if (equipment.isPending) {
    return (
      <section className="card">
        <p>장비를 불러오는 중입니다.</p>
      </section>
    );
  }

  if (equipment.isError) {
    return (
      <section className="card stack">
        <h1>신청</h1>
        <p className="error" role="alert">
          대상 장비를 불러오지 못했습니다. {describeError(equipment.error)}
        </p>
        <Link to="/">장비 목록으로</Link>
      </section>
    );
  }

  const target = equipment.data;
  return (
    <section className="card">
      <h1>신청</h1>
      <form className="stack" onSubmit={handleSubmit} noValidate>
        <div className="row">
          <EquipmentPhoto id={target.id} name={target.name} hasPhoto={target.hasPhoto} />
          <div className="row-body">
            <span className="muted">대상 장비</span>
            <strong>{target.name}</strong>
          </div>
        </div>
        <label>
          신청 사유
          <textarea
            name="reason"
            rows={4}
            value={reason}
            aria-invalid={reasonError ? "true" : "false"}
            disabled={busy}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          {reasonError && (
            <span className="field-error" role="alert">
              {reasonError}
            </span>
          )}
        </label>
        {message && (
          <p className="error" role="alert">
            {message}
          </p>
        )}
        {done && (
          <p className="notice" role="status">
            신청했습니다. 상태는 신청이며 관리자가 배지를 발급하면 바뀝니다.{" "}
            <Link to="/requests">신청 목록 보기</Link>
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={busy}>
            신청
          </button>
          <Link to="/">장비 목록으로</Link>
        </div>
      </form>
    </section>
  );
}
