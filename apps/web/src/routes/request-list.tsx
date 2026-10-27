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
} from "@/components/page/page.tsx";
import { Pager } from "@/components/pager/pager.tsx";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import layout from "@/components/ui/layout.module.css";
import records from "@/components/ui/records.module.css";
import table from "@/components/ui/table.module.css";
import { RegisteredGate } from "@/features/auth/registered-gate.tsx";
import {
  ALL_DEPARTMENTS,
  departmentFilterOptions,
  parseDepartmentFilter,
} from "@/features/requests/departments.ts";
import {
  ALL_RENTERS,
  listAllUsers,
  missingRenterOption,
  RENTER_OPTIONS_QUERY_KEY,
  renterOptionLabel,
  requestListQuery,
} from "@/features/requests/renters.ts";
import {
  emptyRequestMessage,
  isRequestStatus,
  type RequestSearch,
  requestFilterSearch,
  returnedNote,
  statusLabels,
} from "@/features/requests/status/status.ts";
import { StatusTag } from "@/features/requests/status/status-tag.tsx";
import { api } from "@/lib/api-client.ts";
import {
  type RentalRequest,
  type RequestStatus,
  requestStatuses,
  type UserSummary,
} from "@/lib/api-schema.ts";
import { describeError } from "@/lib/error-messages.ts";
import { PAGE_SIZE } from "@/lib/pagination.ts";

const route = getRouteApi("/requests");

/**
 * 신청 목록. 대여자는 본인 신청만, 관리자는 전체와 신청자를 본다. 상태별로 거른다.
 * 관리자는 대상자 select로 한 사용자의 신청만, 부서 select로 한 부서 신청자의 신청만 볼 수 있다
 * (기본 전체). 대여자에게는 두 select가 없다.
 */
export function RequestListPage() {
  return <RegisteredGate>{(me) => <RequestList isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function RequestList({ isAdmin }: { isAdmin: boolean }) {
  const { status, renterId, department, page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const query = requestListQuery({ isAdmin, status, renterId, department, page, size: PAGE_SIZE });

  const list = useQuery({
    queryKey: [
      "requests",
      {
        status: query.status ?? null,
        renterId: query.renterId ?? null,
        department: query.department ?? null,
        page: query.page,
      },
    ],
    queryFn: () => api.listRequests(query),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const titleText = isAdmin ? "신청 목록" : "내 신청";
  return (
    <Page labelledBy="request-list-title">
      <PageHeader
        title={titleText}
        titleId="request-list-title"
        summary={list.data ? `전체 ${list.data.total}건` : undefined}
      />
      <RequestFilterBar
        isAdmin={isAdmin}
        status={status}
        renterId={query.renterId}
        department={query.department}
        onChange={(next) => {
          // 거름을 바꾸면 1쪽으로 돌아간다.
          void navigate({ search: requestFilterSearch(next) });
        }}
      />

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
              {emptyRequestMessage({
                isAdmin,
                status,
                renterId: query.renterId,
                department: query.department,
              })}{" "}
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
              {/* 대여자 표는 열이 셋이라 사유 칸을 넓게 둔다. 잘리면 title로 전체를 본다. */}
              <td className={`${table.truncate} ${isAdmin ? table.wide : table.reasonWide}`}>
                <span className={table.clip} title={item.reason}>
                  {item.reason}
                </span>
              </td>
              {isAdmin && (
                <td>
                  <span className={table.cellLabel}>신청자</span>
                  {/* 이름과 연락처를 두 줄로 둔다(가운뎃점이 줄 끝에 남지 않게). 좁은 화면 카드형에서는 한 줄로 잇는다. */}
                  <span className={table.person}>
                    <span>{item.requester.name}</span>
                    <span className={table.nowrap}>{item.requester.contact}</span>
                  </span>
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

type RequestFilter = Pick<RequestSearch, "status" | "renterId" | "department">;

/**
 * 신청 목록의 도구 줄. 상태 select는 모두에게, 대상자·부서 select는 관리자에게만 둔다.
 * 고른 값은 onChange로 넘기고, 쪽 번호는 부르는 쪽이 지운다(1쪽).
 */
export function RequestFilterBar({
  isAdmin,
  status,
  renterId,
  department,
  onChange,
}: {
  isAdmin: boolean;
  status: RequestStatus | undefined;
  renterId: string | undefined;
  department: string | undefined;
  onChange: (next: RequestFilter) => void;
}) {
  const current = { status, renterId, department };
  return (
    <Toolbar>
      <label className={pageField}>
        상태
        <select
          value={status ?? ""}
          onChange={(event) => {
            const value = event.target.value;
            onChange({ ...current, status: isRequestStatus(value) ? value : undefined });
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
        <AdminRequestFilters
          renterId={renterId}
          department={department}
          onRenter={(next) => {
            onChange({ ...current, renterId: next });
          }}
          onDepartment={(next) => {
            onChange({ ...current, department: next });
          }}
        />
      )}
    </Toolbar>
  );
}

const USER_OPTIONS_ERROR_ID = "renter-options-error";

/**
 * 관리자 신청 목록의 대상자·부서 select. 두 옵션 모두 GET /api/users의 가입 사용자 전체로 만든다
 * (한 번 불러와 함께 쓴다). 불러오는 중·실패 안내는 두 select 뒤에 한 번만 둔다.
 */
function AdminRequestFilters({
  renterId,
  department,
  onRenter,
  onDepartment,
}: {
  renterId: string | undefined;
  department: string | undefined;
  onRenter: (renterId: string | undefined) => void;
  onDepartment: (department: string | undefined) => void;
}) {
  const users = useQuery({
    queryKey: RENTER_OPTIONS_QUERY_KEY,
    queryFn: () => listAllUsers(api),
    retry: false,
  });
  const describedBy = users.isError ? USER_OPTIONS_ERROR_ID : undefined;

  return (
    <div className={`${layout.filterGroup} ${layout.boundedFilters}`}>
      <RenterSelect
        value={renterId}
        users={users.data}
        describedBy={describedBy}
        onChange={onRenter}
      />
      <DepartmentSelect
        value={department}
        users={users.data}
        describedBy={describedBy}
        onChange={onDepartment}
      />
      {users.isPending && (
        <span className={`${feedback.muted} ${feedback.hint}`} role="status">
          대상자·부서 목록을 불러오는 중입니다.
        </span>
      )}
      {users.isError && (
        <>
          <span id={USER_OPTIONS_ERROR_ID} className={feedback.fieldError} role="alert">
            대상자·부서 목록을 불러오지 못했습니다. {describeError(users.error)}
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
            {users.isFetching ? "불러오는 중" : "목록 다시 불러오기"}
          </button>
        </>
      )}
    </div>
  );
}

/** 대상자 select. 옵션은 가입 사용자 전체다. */
function RenterSelect({
  value,
  users,
  describedBy,
  onChange,
}: {
  value: string | undefined;
  users: readonly UserSummary[] | undefined;
  describedBy: string | undefined;
  onChange: (renterId: string | undefined) => void;
}) {
  const missing = missingRenterOption(value, users);
  return (
    <label className={pageField}>
      대상자
      <select
        value={value ?? ALL_RENTERS}
        aria-describedby={describedBy}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === ALL_RENTERS ? undefined : next);
        }}
      >
        <option value={ALL_RENTERS}>전체</option>
        {missing && <option value={missing.value}>{missing.label}</option>}
        {users?.map((user) => (
          <option key={user.id} value={user.id}>
            {renterOptionLabel(user)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 부서 select. 옵션은 가입 사용자의 부서 값(공백 정리·중복 제거·가나다순)이다. */
function DepartmentSelect({
  value,
  users,
  describedBy,
  onChange,
}: {
  value: string | undefined;
  users: readonly UserSummary[] | undefined;
  describedBy: string | undefined;
  onChange: (department: string | undefined) => void;
}) {
  const options = departmentFilterOptions(users, value);
  return (
    <label className={pageField}>
      부서
      <select
        name="department"
        value={value ?? ALL_DEPARTMENTS}
        aria-describedby={describedBy}
        onChange={(event) => {
          onChange(parseDepartmentFilter(event.target.value));
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
