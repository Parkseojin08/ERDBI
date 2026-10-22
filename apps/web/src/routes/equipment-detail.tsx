// 장비 상세. 현재 상태(대여 가능·불가)·처리 중·배지 이력을 보인다.
// 관리자는 권한자 정보와 반납 확인 서명을 쓴다. 대여자는 본인 배지만 본다.
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useConfig } from "wagmi";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { SignGuardNotice, useSignButtonState } from "../components/sign-guard-notice.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { categoryLabel } from "../features/categories/categories.ts";
import { historyTypeLabels } from "../features/requests/status.ts";
import { ApiError, api } from "../lib/api-client.ts";
import type { BadgeHistoryItem, EquipmentAdminDetail } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";
import { requestReturn, type TxRequestResult } from "../tx/actions.ts";
import { logTxFailure } from "../tx/diagnostics.ts";

const route = getRouteApi("/equipment/$id");

const holderMismatchLabels: Record<string, string> = {
  equipment: "장비 다름",
  renter: "대여자 다름",
  "missing-request": "신청 없음",
};

export function EquipmentDetailPage() {
  return <RegisteredGate>{(me) => <EquipmentDetail isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function EquipmentDetail({ isAdmin }: { isAdmin: boolean }) {
  const { id } = route.useParams();
  const config = useConfig();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const signState = useSignButtonState();

  const detail = useQuery({
    queryKey: ["equipment", "detail", id],
    queryFn: () => api.getEquipment(id),
    retry: false,
  });
  const badges = useQuery({
    queryKey: ["equipment", "badges", id, { page }],
    queryFn: () => api.listEquipmentBadges(id, { page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  async function run(action: () => Promise<TxRequestResult>) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (result.kind === "sent") {
        await queryClient.invalidateQueries({ queryKey: ["equipment", "detail", id] });
        await queryClient.invalidateQueries({ queryKey: ["equipment", "badges", id] });
      } else {
        setMessage(result.message);
      }
    } catch (error) {
      // 지갑 단계 밖(입력 조회 등)의 오류도 개발 모드에서 콘솔에 남긴다. 화면 문구는 그대로다.
      logTxFailure("equipment-detail", error);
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

  function handleReturn(badgeId: string) {
    void run(() => requestReturn(config, badgeId));
  }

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
        <Link to="/" className={controls.textLink}>
          장비 목록으로
        </Link>
      </section>
    );
  }

  const equipment = detail.data;
  const holder = "holder" in equipment ? equipment.holder : null;
  // 반납 확인은 관리자이고 대여 중인 배지다. 자기 배지라도 미리 막지 않는다.
  const canReturn = isAdmin && holder?.badgeStatus === "RENTED";

  return (
    <section className={`${layout.card} ${layout.stack}`}>
      <h1>{equipment.name}</h1>
      <EquipmentPhoto
        id={equipment.id}
        name={equipment.name}
        hasPhoto={equipment.hasPhoto}
        size="large"
      />
      <dl className={records.info}>
        <dt>분류</dt>
        <dd>{categoryLabel(equipment.categoryName)}</dd>
        <dt>현재 상태</dt>
        <dd>
          <span
            className={`${feedback.tag} ${equipment.available ? feedback.tagOk : feedback.tagNeutral}`}
          >
            {equipment.available ? "대여 가능" : "대여 불가"}
          </span>{" "}
          {equipment.pending && (
            <span className={`${feedback.tag} ${feedback.tagPending}`}>처리 중</span>
          )}
        </dd>
      </dl>
      {holder && <HolderBlock holder={holder} />}
      {message && (
        <p className={feedback.error} role="alert">
          {message}
        </p>
      )}
      {/* 끊김·체인 다름이면 반납 확인 버튼 자리에 안내와 다시 연결(전환) 버튼을 보인다. */}
      {canReturn && signState === "blocked" && <SignGuardNotice />}
      <div className={layout.actions}>
        <Link
          to="/equipment/$id/request"
          params={{ id: equipment.id }}
          className={controls.buttonLink}
        >
          신청
        </Link>
        {signState === "ready" && canReturn && holder && (
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => handleReturn(holder.badgeId)}
          >
            반납 확인
          </button>
        )}
        {isAdmin && (
          <Link
            to="/equipment/$id/edit"
            params={{ id: equipment.id }}
            className={`${controls.buttonLink} ${controls.secondary}`}
          >
            수정
          </Link>
        )}
        <Link to="/" className={controls.textLink}>
          장비 목록으로
        </Link>
      </div>
      <BadgesBlock
        items={badges.data?.items}
        total={badges.data?.total}
        page={badges.data?.page ?? page}
        size={badges.data?.size ?? PAGE_SIZE}
        isPending={badges.isPending}
        isError={badges.isError}
        error={badges.error}
        onPage={setPage}
        onRetry={() => {
          void badges.refetch();
        }}
      />
    </section>
  );
}

function HolderBlock({ holder }: { holder: NonNullable<EquipmentAdminDetail["holder"]> }) {
  const borrower = holder.borrower;
  const hasProfile = borrower.name !== null && borrower.department !== null;
  return (
    <dl className={records.info}>
      <dt>권한자 정보</dt>
      <dd>
        배지 {holder.badgeId} · {holder.badgeStatus === "RENTED" ? "대여 중" : "수령 전 승인"}
        <br />
        대여자{" "}
        <span className={records.address} title={borrower.address}>
          {borrower.address}
        </span>
        <br />
        {hasProfile ? (
          <>
            {borrower.name} · {borrower.department} · {borrower.contact}
          </>
        ) : (
          <span className={feedback.muted}>가입 정보 없음</span>
        )}
        {holder.mismatch && (
          <p className={feedback.error} role="alert">
            기록이 신청과 다릅니다(사유:{" "}
            {holder.mismatchReasons
              .map((reason) => holderMismatchLabels[reason] ?? reason)
              .join("· ")}
            )
          </p>
        )}
      </dd>
    </dl>
  );
}

function BadgesBlock({
  items,
  total,
  page,
  size,
  isPending,
  isError,
  error,
  onPage,
  onRetry,
}: {
  items: BadgeHistoryItem[] | undefined;
  total: number | undefined;
  page: number;
  size: number;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onPage: (next: number) => void;
  onRetry: () => void;
}) {
  return (
    <div className={layout.stack}>
      <h2>배지 이력</h2>
      {isPending && <p>이력을 불러오는 중입니다.</p>}
      {isError && (
        <div className={layout.stack}>
          <p className={feedback.error} role="alert">
            이력을 불러오지 못했습니다. {describeError(error)}
          </p>
          <button type="button" onClick={onRetry}>
            다시 불러오기
          </button>
        </div>
      )}
      {items &&
        (items.length === 0 ? (
          <p className={records.empty}>
            이력이 없습니다. 발급이나 수령이 기록되면 여기에 나타납니다.
          </p>
        ) : (
          <>
            <ul className={records.rows}>
              {items.map((item) => (
                <li
                  key={`${item.txHash}-${item.type}`}
                  className={`${records.row} ${records.rowTop}`}
                >
                  <div className={records.rowBody}>
                    <div className={records.rowLine}>
                      <span className={records.rowTitle}>{historyTypeLabels[item.type]}</span>
                      <span className={feedback.muted}>
                        {new Date(item.blockTime).toLocaleString()}
                      </span>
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
            <Pager page={page} size={size} total={total ?? 0} onPage={onPage} />
          </>
        ))}
    </div>
  );
}
