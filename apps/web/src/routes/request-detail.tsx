// 신청 상세. 배지 상태·이력·불일치를 보이고, 대여자는 수령 확인에,
// 관리자는 발급에 서명한다. 버튼 조건은 API 응답으로 정한다.

import { normalizeAddress } from "@erbdi/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useConfig } from "wagmi";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { SignGuardNotice, useSignButtonState } from "../components/sign-guard-notice.tsx";
import { StatusTag } from "../components/status-tag.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { requestDetailActions } from "../features/requests/request-detail-actions.ts";
import { historyTypeLabels, returnedNote, statusLabels } from "../features/requests/status.ts";
import { ApiError, api } from "../lib/api-client.ts";
import type { RentalRequestDetail } from "../lib/api-schema.ts";
import { describeError, describeRequestDetailError } from "../lib/error-messages.ts";
import { requestIssue, requestReceive, type TxRequestResult } from "../tx/actions.ts";
import { logTxFailure } from "../tx/diagnostics.ts";

const route = getRouteApi("/requests/$id");

const mismatchReasonLabels: Record<string, string> = {
  equipment: "장비 다름",
  renter: "대여자 다름",
};

export function RequestDetailPage() {
  return (
    <RegisteredGate>
      {(me) => <RequestDetail isAdmin={me.isAdmin} address={me.address} />}
    </RegisteredGate>
  );
}

function RequestDetail({ isAdmin, address }: { isAdmin: boolean; address: string }) {
  const { id } = route.useParams();
  const config = useConfig();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signState = useSignButtonState();

  const detail = useQuery({
    queryKey: ["requests", "detail", id],
    queryFn: () => api.getRequest(id),
    retry: false,
  });

  async function run(action: () => Promise<TxRequestResult>) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (result.kind === "sent") {
        // 처리 중 표시는 공통 자리에서 보인다. 상세는 다시 받아 처리 중을 보인다.
        await queryClient.invalidateQueries({ queryKey: ["requests", "detail", id] });
      } else {
        setMessage(result.message);
      }
    } catch (error) {
      // 지갑 단계 밖(입력 조회 등)의 오류도 개발 모드에서 콘솔에 남긴다. 화면 문구는 그대로다.
      logTxFailure("request-detail", error);
      setMessage(
        error instanceof ApiError
          ? describeError(error)
          : error instanceof Error
            ? error.message
            : String(error),
      );
    } finally {
      setBusy(false);
    }
  }

  function handleIssue() {
    void run(async () => {
      const input = await api.getIssueInput(id);
      return requestIssue(config, { ...input, renter: normalizeAddress(input.renter) });
    });
  }

  function handleReceive(badgeId: string) {
    void run(() => requestReceive(config, badgeId));
  }

  if (detail.isPending) {
    return (
      <section className={layout.card}>
        <p>신청을 불러오는 중입니다.</p>
      </section>
    );
  }

  if (detail.isError) {
    return (
      <section className={`${layout.card} ${layout.stack}`}>
        <p className={feedback.error} role="alert">
          {describeRequestDetailError(detail.error)}
        </p>
        <Link to="/requests" className={controls.textLink}>
          신청 목록으로
        </Link>
      </section>
    );
  }

  const data = detail.data;
  // 발급은 관리자이고 배지가 없는 신청, 수령 확인은 로그인 주소가 배지의 대여자인 사람이다(관리자 포함).
  const badgeId = data.badge?.id;
  const { canIssue, canReceive } = requestDetailActions(isAdmin, data, address);
  const hasSignAction = canIssue || (canReceive && badgeId !== undefined);

  return (
    <section className={`${layout.card} ${layout.stack}`}>
      <h1>신청 상세</h1>
      <dl className={records.info}>
        <dt>장비</dt>
        <dd>
          <Link
            to="/equipment/$id"
            params={{ id: data.equipment.id }}
            className={controls.textLink}
          >
            {data.equipment.name}
          </Link>
        </dd>
        <dt>사유</dt>
        <dd className={records.reason}>{data.reason}</dd>
        <dt>상태</dt>
        <dd>
          <StatusTag status={data.status} />{" "}
          {data.status === "RETURNED" && <span className={feedback.muted}>{returnedNote}</span>}{" "}
          {data.pending && (
            <span className={`${feedback.tag} ${feedback.tagPending}`}>처리 중</span>
          )}
        </dd>
        {isAdmin && (
          <>
            <dt>신청자</dt>
            <dd>
              {data.requester.name} · {data.requester.department} · {data.requester.contact}
              <br />
              <span className={records.address} title={data.requester.address}>
                {data.requester.address}
              </span>
            </dd>
          </>
        )}
      </dl>
      {data.badge && <BadgeBlock badge={data.badge} />}
      <HistoryBlock history={data.history} />
      {message && (
        <p className={feedback.error} role="alert">
          {message}
        </p>
      )}
      {/* 끊김·체인 다름이면 발급·수령 확인 버튼 자리에 안내와 다시 연결(전환) 버튼을 보인다. */}
      {hasSignAction && signState === "blocked" && <SignGuardNotice />}
      <div className={layout.actions}>
        {signState === "ready" && canIssue && (
          <button type="button" disabled={busy} aria-busy={busy} onClick={handleIssue}>
            발급
          </button>
        )}
        {signState === "ready" && canReceive && badgeId && (
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => handleReceive(badgeId)}
          >
            수령 확인
          </button>
        )}
        <Link to="/requests" className={controls.textLink}>
          신청 목록으로
        </Link>
      </div>
    </section>
  );
}

function BadgeBlock({ badge }: { badge: NonNullable<RentalRequestDetail["badge"]> }) {
  return (
    <dl className={records.info}>
      <dt>대여권</dt>
      <dd>
        {statusLabels[badge.status]} (배지 {badge.id})
        {badge.mismatch && (
          <p className={feedback.error} role="alert">
            기록이 신청과 다릅니다(사유:{" "}
            {badge.mismatchReasons
              .map((reason) => mismatchReasonLabels[reason] ?? reason)
              .join("· ")}
            )
          </p>
        )}
      </dd>
    </dl>
  );
}

function HistoryBlock({ history }: { history: RentalRequestDetail["history"] }) {
  if (history.length === 0) return null;
  return (
    <div className={layout.stack}>
      <h2>이력</h2>
      <ul className={records.rows}>
        {history.map((item) => (
          <li key={`${item.txHash}-${item.type}`} className={`${records.row} ${records.rowTop}`}>
            <div className={records.rowBody}>
              <div className={records.rowLine}>
                <span className={records.rowTitle}>{historyTypeLabels[item.type]}</span>
                <span className={feedback.muted}>{new Date(item.blockTime).toLocaleString()}</span>
              </div>
              <span className={records.address} title={item.signer}>
                서명자 {item.signer}
              </span>
              <span className={records.address} title={item.txHash}>
                트랜잭션 {item.txHash}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
