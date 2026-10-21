import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { StatusTag } from "../components/status-tag.tsx";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { isRequestStatus, returnedNote, statusLabels } from "../features/requests/status.ts";
import { api } from "../lib/api-client.ts";
import { requestStatuses } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";

const route = getRouteApi("/requests");

/** 신청 목록. 대여자는 본인 신청만, 관리자는 전체와 신청자를 본다. 상태별로 거른다. */
export function RequestListPage() {
  return <RegisteredGate>{(me) => <RequestList isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function RequestList({ isAdmin }: { isAdmin: boolean }) {
  const { status, page = 1 } = route.useSearch();
  const navigate = route.useNavigate();

  const list = useQuery({
    queryKey: ["requests", { status: status ?? null, page }],
    queryFn: () => api.listRequests({ status, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  return (
    <section className={`${layout.card} ${layout.stack}`}>
      <h1>{isAdmin ? "신청 목록" : "내 신청"}</h1>
      <label className={layout.inlineField}>
        상태
        <select
          value={status ?? ""}
          onChange={(event) => {
            const value = event.target.value;
            void navigate({ search: isRequestStatus(value) ? { status: value } : {} });
          }}
        >
          <option value="">전체</option>
          {requestStatuses.map((value) => (
            <option key={value} value={value}>
              {statusLabels[value]}
            </option>
          ))}
        </select>
      </label>

      {list.isPending && <p>신청 목록을 불러오는 중입니다.</p>}
      {list.isError && (
        <div className={layout.stack}>
          <p className={feedback.error} role="alert">
            신청 목록을 불러오지 못했습니다. {describeError(list.error)}
          </p>
          <button
            type="button"
            onClick={() => {
              void list.refetch();
            }}
          >
            다시 불러오기
          </button>
        </div>
      )}
      {list.data &&
        (list.data.items.length === 0 ? (
          <p className={records.empty}>
            {status
              ? "이 상태의 신청이 없습니다. 다른 상태를 골라 보세요."
              : isAdmin
                ? "아직 접수된 신청이 없습니다."
                : "아직 신청한 장비가 없습니다."}{" "}
            <Link to="/">장비 목록에서 신청하기</Link>
          </p>
        ) : (
          <>
            {list.data.syncPending && (
              <p className={feedback.notice} role="status">
                전체 처리 중
              </p>
            )}
            <ul className={records.rows}>
              {list.data.items.map((item) => (
                <li key={item.id} className={`${records.row} ${records.rowTop}`}>
                  <div className={records.rowBody}>
                    <div className={records.rowLine}>
                      <Link
                        to="/requests/$id"
                        params={{ id: item.id }}
                        className={records.rowTitle}
                      >
                        {item.equipment.name}
                      </Link>
                      <StatusTag status={item.status} />
                      {item.status === "RETURNED" && (
                        <span className={feedback.muted}>{returnedNote}</span>
                      )}
                      {item.pending && (
                        <span className={`${feedback.tag} ${feedback.tagPending}`}>처리 중</span>
                      )}
                    </div>
                    <p className={records.reason}>{item.reason}</p>
                    {isAdmin && (
                      <p className={`${feedback.muted} ${records.requester}`}>
                        신청자 {item.requester.name} · {item.requester.department} ·{" "}
                        {item.requester.contact}
                        <br />
                        <span className={records.address} title={item.requester.address}>
                          {item.requester.address}
                        </span>
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <Pager
              page={list.data.page}
              size={list.data.size}
              total={list.data.total}
              onPage={(next) => {
                void navigate({
                  search: (prev) => ({ ...prev, page: next > 1 ? next : undefined }),
                });
              }}
            />
          </>
        ))}
    </section>
  );
}
