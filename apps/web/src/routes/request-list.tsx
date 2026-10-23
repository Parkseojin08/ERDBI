import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  Page,
  PageBody,
  PageFooter,
  PageHeader,
  PageNotes,
  pageField,
  Toolbar,
} from "../components/page.tsx";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { StatusTag } from "../components/status-tag.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import table from "../components/ui/table.module.css";
import {
  ALL_RENTERS,
  listAllUsers,
  missingRenterOption,
  RENTER_OPTIONS_QUERY_KEY,
  renterOptionLabel,
  requestListQuery,
} from "../features/requests/renters.ts";
import {
  isRequestStatus,
  type RequestSearch,
  returnedNote,
  statusLabels,
} from "../features/requests/status.ts";
import { api } from "../lib/api-client.ts";
import { type RentalRequest, requestStatuses } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";

const route = getRouteApi("/requests");

/**
 * 신청 목록. 대여자는 본인 신청만, 관리자는 전체와 신청자를 본다. 상태별로 거른다.
 * 관리자는 대상자 select로 한 사용자의 신청만 볼 수 있다(기본 전체). 대여자에게는 select가 없다.
 */
export function RequestListPage() {
  return <RegisteredGate>{(me) => <RequestList isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function RequestList({ isAdmin }: { isAdmin: boolean }) {
  const { status, renterId, page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const query = requestListQuery({ isAdmin, status, renterId, page, size: PAGE_SIZE });

  const list = useQuery({
    queryKey: [
      "requests",
      { status: query.status ?? null, renterId: query.renterId ?? null, page: query.page },
    ],
    queryFn: () => api.listRequests(query),
    placeholderData: keepPreviousData,
    retry: false,
  });

  // 필터를 바꾸면 1쪽으로 돌아간다.
  function setFilter(next: Pick<RequestSearch, "status" | "renterId">) {
    void navigate({
      search: {
        ...(next.status ? { status: next.status } : {}),
        ...(next.renterId ? { renterId: next.renterId } : {}),
      },
    });
  }

  const titleText = isAdmin ? "신청 목록" : "내 신청";
  return (
    <Page labelledBy="request-list-title">
      <PageHeader
        title={titleText}
        titleId="request-list-title"
        summary={list.data ? `전체 ${list.data.total}건` : undefined}
      />
      <Toolbar>
        <label className={pageField}>
          상태
          <select
            value={status ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              setFilter({
                status: isRequestStatus(value) ? value : undefined,
                renterId: query.renterId,
              });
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
        {isAdmin && (
          <RenterSelect
            value={query.renterId}
            onChange={(next) => {
              setFilter({ status, renterId: next });
            }}
          />
        )}
      </Toolbar>

      {list.isPending && (
        <PageBody>
          <p role="status">신청 목록을 불러오는 중입니다.</p>
        </PageBody>
      )}
      {list.isError && (
        <PageBody>
          <p className={feedback.error} role="alert">
            신청 목록을 불러오지 못했습니다. {describeError(list.error)}
          </p>
          <button
            type="button"
            className={layout.selfStart}
            onClick={() => {
              void list.refetch();
            }}
          >
            다시 불러오기
          </button>
        </PageBody>
      )}
      {list.data &&
        (list.data.items.length === 0 ? (
          <PageBody>
            <p className={records.empty}>
              {query.renterId
                ? "이 대상자의 신청이 없습니다. 대상자나 상태를 바꿔 보세요."
                : status
                  ? "이 상태의 신청이 없습니다. 다른 상태를 골라 보세요."
                  : isAdmin
                    ? "아직 접수된 신청이 없습니다."
                    : "아직 신청한 장비가 없습니다."}{" "}
              <Link to="/">장비 목록에서 신청하기</Link>
            </p>
          </PageBody>
        ) : (
          <PageBody flush>
            {list.data.syncPending && (
              <PageNotes>
                <p className={feedback.notice} role="status">
                  전체 처리 중
                </p>
              </PageNotes>
            )}
            <RequestTable items={list.data.items} isAdmin={isAdmin} caption={titleText} />
            <PageFooter>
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
            </PageFooter>
          </PageBody>
        ))}
    </Page>
  );
}

/**
 * 신청 목록 표. 관리자에게만 신청자·부서·지갑 주소 열을 둔다.
 * 부서는 길면 말줄임하고 전체 값은 title로 둔다.
 */
export function RequestTable({
  items,
  isAdmin,
  caption,
}: {
  items: readonly RentalRequest[];
  isAdmin: boolean;
  caption: string;
}) {
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <caption className={feedback.srOnly}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">장비</th>
            <th scope="col">상태</th>
            <th scope="col">신청 사유</th>
            {isAdmin && <th scope="col">신청자</th>}
            {isAdmin && <th scope="col">부서</th>}
            {isAdmin && <th scope="col">지갑 주소</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className={table.primary}>
                <Link to="/requests/$id" params={{ id: item.id }} className={table.titleLink}>
                  {item.equipment.name}
                </Link>
              </td>
              <td className={table.shrink}>
                <span className={table.tags}>
                  <StatusTag status={item.status} />
                  {item.status === "RETURNED" && (
                    <span className={table.muted}>{returnedNote}</span>
                  )}
                  {item.pending && (
                    <span className={`${feedback.tag} ${feedback.tagPending}`}>처리 중</span>
                  )}
                </span>
              </td>
              <td className={`${table.truncate} ${table.wide}`}>
                <span className={table.clip} title={item.reason}>
                  {item.reason}
                </span>
              </td>
              {isAdmin && (
                <td>
                  <span className={table.cellLabel}>신청자</span>
                  {item.requester.name} ·{" "}
                  <span className={table.nowrap}>{item.requester.contact}</span>
                </td>
              )}
              {isAdmin && (
                <td className={`${table.truncate} ${table.narrow} ${table.labeled}`}>
                  <span className={table.cellLabel}>부서</span>
                  <span className={table.clip} title={item.requester.department}>
                    {item.requester.department}
                  </span>
                </td>
              )}
              {isAdmin && (
                <td className={`${table.truncate} ${table.narrow}`}>
                  <span
                    className={`${table.clip} ${table.mono} ${table.muted}`}
                    title={item.requester.address}
                  >
                    {item.requester.address}
                  </span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 관리자 신청 목록의 대상자 select. 옵션은 GET /api/users의 가입 사용자 전체다. */
function RenterSelect({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (renterId: string | undefined) => void;
}) {
  const users = useQuery({
    queryKey: RENTER_OPTIONS_QUERY_KEY,
    queryFn: () => listAllUsers(api),
    retry: false,
  });
  const missing = missingRenterOption(value, users.data);

  return (
    <div className={layout.filterGroup}>
      <label className={pageField}>
        대상자
        <select
          value={value ?? ALL_RENTERS}
          aria-describedby={users.isError ? "renter-options-error" : undefined}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === ALL_RENTERS ? undefined : next);
          }}
        >
          <option value={ALL_RENTERS}>전체</option>
          {missing && <option value={missing.value}>{missing.label}</option>}
          {users.data?.map((user) => (
            <option key={user.id} value={user.id}>
              {renterOptionLabel(user)}
            </option>
          ))}
        </select>
      </label>
      {users.isPending && (
        <span className={`${feedback.muted} ${feedback.hint}`} role="status">
          대상자 목록을 불러오는 중입니다.
        </span>
      )}
      {users.isError && (
        <>
          <span id="renter-options-error" className={feedback.fieldError} role="alert">
            대상자 목록을 불러오지 못했습니다. {describeError(users.error)}
          </span>
          <button
            type="button"
            className={controls.ghost}
            disabled={users.isFetching}
            aria-busy={users.isFetching}
            onClick={() => {
              void users.refetch();
            }}
          >
            {users.isFetching ? "불러오는 중" : "대상자 다시 불러오기"}
          </button>
        </>
      )}
    </div>
  );
}
