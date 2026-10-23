// 통계 (관리자). 장비별 발급 건수·현재 대여 여부, 상태별 신청 건수를 보인다.
// 현재 대여 여부는 대여 중만이며 대여 가능 여부로 읽히지 않게 "대여 중"으로 보인다.
// 사이드바 관리자 메뉴의 "통계"(/statistics)다. 접근 판정은 AdminGate가 한다.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AdminGate } from "../components/admin-gate.tsx";
import { Page, PageBody, PageHeader, PageSection } from "../components/page.tsx";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import table from "../components/ui/table.module.css";
import { statusLabels } from "../features/requests/status.ts";
import { api } from "../lib/api-client.ts";
import { requestStatuses } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";
import styles from "./statistics.module.css";

/** 통계(관리자, 사이드바 "통계" 메뉴, /statistics). 관리자가 아니면 화면과 데이터 요청을 막는다. */
export function StatisticsPage() {
  return <AdminGate>{() => <Statistics />}</AdminGate>;
}

/** 상태별 신청 건수(숫자 칸)를 먼저 두고, 그 아래에 장비별 발급 건수 표를 둔다. */
function Statistics() {
  const statistics = useQuery({
    queryKey: ["statistics"],
    queryFn: () => api.getStatistics(),
    retry: false,
  });

  let content: ReactNode;
  if (statistics.isPending) {
    content = (
      <PageBody>
        <p role="status">통계를 불러오는 중입니다.</p>
      </PageBody>
    );
  } else if (statistics.isError) {
    content = (
      <PageBody>
        <p className={feedback.error} role="alert">
          통계를 불러오지 못했습니다. {describeError(statistics.error)}
        </p>
        <button
          type="button"
          className={layout.selfStart}
          disabled={statistics.isFetching}
          aria-busy={statistics.isFetching}
          onClick={() => {
            void statistics.refetch();
          }}
        >
          {statistics.isFetching ? "불러오는 중" : "다시 불러오기"}
        </button>
      </PageBody>
    );
  } else {
    const data = statistics.data;
    content = (
      <PageBody>
        {data.syncPending && (
          <p className={feedback.notice} role="status">
            전체 처리 중
          </p>
        )}
        <PageSection title="상태별 신청 건수" titleId="statistics-requests">
          <dl className={records.statGrid}>
            {requestStatuses.map((status) => (
              <div key={status} className={records.statCell}>
                <dt>{statusLabels[status]}</dt>
                <dd>{data.requests[status]}</dd>
              </div>
            ))}
          </dl>
        </PageSection>
        <PageSection title="장비별 발급 건수" titleId="statistics-equipment">
          {data.equipment.length === 0 ? (
            <p className={records.empty}>
              아직 등록된 장비가 없습니다. 장비를 등록하면 발급 건수가 여기에 집계됩니다.
            </p>
          ) : (
            <div className={`${table.wrap} ${table.framed}`}>
              <table className={table.table}>
                <caption className={feedback.srOnly}>장비별 발급 건수</caption>
                <thead>
                  <tr>
                    <th scope="col">장비</th>
                    <th scope="col" className={table.shrink}>
                      현재
                    </th>
                    <th scope="col" className={`${table.shrink} ${table.num}`}>
                      발급 건수
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.equipment.map((row) => (
                    <tr key={row.equipmentId}>
                      <td className={table.primary}>
                        <Link
                          to="/equipment/$id"
                          params={{ id: row.equipmentId }}
                          className={table.titleLink}
                        >
                          {row.equipmentName}
                        </Link>
                      </td>
                      <td className={table.shrink}>
                        {row.rented && (
                          <span className={`${feedback.tag} ${feedback.tagNeutral}`}>대여 중</span>
                        )}
                      </td>
                      <td className={`${table.shrink} ${table.num} ${table.end}`}>
                        <span className={styles.count}>{row.issuedCount}</span>
                        <span className={table.muted}>건 발급</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageSection>
      </PageBody>
    );
  }

  return (
    <Page labelledBy="statistics-title" busy={statistics.isPending}>
      <PageHeader title="통계" titleId="statistics-title" />
      {content}
    </Page>
  );
}
