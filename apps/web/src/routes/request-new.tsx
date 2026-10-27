import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { type Connector, useConfig, useConnection, useConnectors } from "wagmi";
import { EquipmentPhoto } from "@/components/equipment-photo/equipment-photo.tsx";
import { Page, PageBody, PageHeader, PageMessage, pageForm } from "@/components/page/page.tsx";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import layout from "@/components/ui/layout.module.css";
import records from "@/components/ui/records.module.css";
import { WalletConnectButtons } from "@/components/wallet-connect-buttons.tsx";
import { RegisteredGate } from "@/features/auth/registered-gate.tsx";
import { submitRequest } from "@/features/requests/request-form.ts";
import {
  CHOOSE_WALLET_NOTICE,
  NO_WALLET_NOTICE,
  requireWalletForRequest,
} from "@/features/requests/wallet-gate.ts";
import { api } from "@/lib/api-client.ts";
import { describeError } from "@/lib/error-messages.ts";
import { connectWallet, hasWindowEthereum, selectableConnectors } from "@/wallet/connect.ts";
import { walletResultMessage } from "@/wallet/messages.ts";

const route = getRouteApi("/equipment/$id/request");

/** 신청 폼의 오류 문구. 진행 중인 신청 때문에 거부되면 내 신청 목록 링크를 붙인다. */
export function RequestFormError({
  message,
  showRequestsLink,
}: {
  message: string;
  showRequestsLink: boolean;
}) {
  return (
    <p className={feedback.error} role="alert">
      {message}
      {showRequestsLink && (
        <>
          {" "}
          <Link to="/requests">내 신청 보기</Link>
        </>
      )}
    </p>
  );
}

/** 신청 등록. 대상 장비는 주소의 장비 식별자로 받고, 사유를 입력한다. */
export function RequestNewPage() {
  return <RegisteredGate>{() => <RequestNew />}</RegisteredGate>;
}

function RequestNew() {
  const { id } = route.useParams();
  return <RequestForm equipmentId={id} />;
}

function RequestForm({ equipmentId }: { equipmentId: string }) {
  const queryClient = useQueryClient();
  const config = useConfig();
  const connection = useConnection();
  const connectors = selectableConnectors(useConnectors(), hasWindowEthereum());
  const equipment = useQuery({
    queryKey: ["equipment", "detail", equipmentId],
    queryFn: () => api.getEquipment(equipmentId),
    retry: false,
  });
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 진행 중인 신청이 있어 거부됐을 때 오류 문구 뒤에 내 신청 목록 링크를 붙인다.
  const [inProgress, setInProgress] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  // 지갑이 여러 개일 때 사용자가 고를 수 있게 연결 버튼을 보이는지(지갑 설계 4절).
  const [choosingWallet, setChoosingWallet] = useState(false);

  async function submit() {
    setBusy(true);
    setMessage(null);
    setInProgress(false);
    setReasonError(null);
    try {
      // 지갑이 연결되어 있지 않으면 신청을 보내지 않고 안내 뒤 연결 창을 연다.
      const gate = await requireWalletForRequest({
        connected: connection.status === "connected",
        alert: (text) => {
          window.alert(text);
        },
        connect: async () => {
          const [only, ...rest] = connectors;
          if (!only) return NO_WALLET_NOTICE;
          if (rest.length > 0) {
            // 여러 개면 자동으로 고르지 않고 지갑 이름이 붙은 버튼을 보인다.
            setChoosingWallet(true);
            return CHOOSE_WALLET_NOTICE;
          }
          return walletResultMessage(await connectWallet(config, only), "지갑 연결");
        },
      });
      if (!gate.proceed) {
        setMessage(gate.notice);
        return;
      }
      const result = await submitRequest(api, { equipmentId, reason });
      if (result.kind === "ok") {
        await queryClient.invalidateQueries({ queryKey: ["requests"] });
        setReason("");
        setDone(true);
      } else if (result.kind === "invalid") {
        setReasonError(result.reason);
      } else if (result.kind === "unavailable") {
        setMessage(result.message);
      } else if (result.kind === "in-progress") {
        setMessage(result.message);
        setInProgress(true);
      } else if (result.kind === "not-found") {
        setMessage("대상 장비를 찾을 수 없습니다. 장비 목록에서 다시 고르세요.");
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function chooseWallet(connector: Connector) {
    setBusy(true);
    setMessage(null);
    try {
      const notice = walletResultMessage(await connectWallet(config, connector), "지갑 연결");
      setMessage(notice);
      if (notice === null) setChoosingWallet(false);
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
      <PageMessage busy>
        <p role="status">장비를 불러오는 중입니다.</p>
      </PageMessage>
    );
  }

  if (equipment.isError) {
    return (
      <Page labelledBy="request-new-title">
        <PageHeader title="신청" titleId="request-new-title" />
        <PageBody>
          <p className={feedback.error} role="alert">
            대상 장비를 불러오지 못했습니다. {describeError(equipment.error)}
          </p>
          <Link to="/" className={controls.textLink}>
            장비 목록으로
          </Link>
        </PageBody>
      </Page>
    );
  }

  const target = equipment.data;
  return (
    <Page labelledBy="request-new-title">
      <PageHeader title="신청" titleId="request-new-title" />
      <PageBody>
        <form
          className={`${layout.stack} ${pageForm}`}
          onSubmit={handleSubmit}
          noValidate
          aria-labelledby="request-new-title"
        >
          <div className={records.row}>
            <EquipmentPhoto id={target.id} name={target.name} hasPhoto={target.hasPhoto} />
            <div className={records.rowBody}>
              <span className={feedback.muted}>대상 장비</span>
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
              <span className={feedback.fieldError} role="alert">
                {reasonError}
              </span>
            )}
          </label>
          {message && <RequestFormError message={message} showRequestsLink={inProgress} />}
          {choosingWallet && connection.status !== "connected" && connectors.length > 0 && (
            <div className={layout.actions}>
              <WalletConnectButtons
                connectors={connectors}
                action="연결"
                busy={busy}
                onConnect={(connector) => {
                  void chooseWallet(connector);
                }}
              />
            </div>
          )}
          {done && (
            <p className={feedback.notice} role="status">
              신청했습니다. 상태는 신청이며 관리자가 배지를 발급하면 바뀝니다.{" "}
              <Link to="/requests">신청 목록 보기</Link>
            </p>
          )}
          <div className={layout.actions}>
            <button type="submit" disabled={busy} aria-busy={busy}>
              신청
            </button>
            <Link to="/" className={controls.textLink}>
              장비 목록으로
            </Link>
          </div>
        </form>
      </PageBody>
    </Page>
  );
}
