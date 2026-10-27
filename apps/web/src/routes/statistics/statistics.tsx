// 통계 (관리자). 장비별 발급 건수·현재 대여 여부, 상태별 신청 건수를 보인다.
// 현재 대여 여부는 대여 중만이며 대여 가능 여부로 읽히지 않게 "대여 중"으로 보인다.
// 사이드바 관리자 메뉴의 "통계"(/statistics)다. 접근 판정은 AdminGate가 한다.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AdminGate } from "../../components/admin-gate.tsx";
import { Page, PageBody, PageHeader, PageSection } from "../../components/page/page.tsx";
import feedback from "../../components/ui/feedback.module.css";
import layout from "../../components/ui/layout.module.css";
import records from "../../components/ui/records.module.css";
import table from "../../components/ui/table.module.css";
import { statusLabels } from "../../features/requests/status.ts";
import { api } from "../../lib/api-client.ts";
import { requestStatuses } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";
import styles from "./statistics.module.css";

/** 통계(관리자, 사이드바 "통계" 메뉴, /statistics). 관리자가 아니면 화면과 데이터 요청을 막는다. */
export function StatisticsPage() {
  return <AdminGate>{() => <Statistics />}</AdminGate>;
}

/**
 * 처리 중 안내. 통계의 syncPending은 반영 대기 이벤트(또는 체인 초기화 미반영)가 있다는 뜻이다(웹 앱 설계 4.1절
 * "목록과 통계의 처리 중은 API가 반영 대기 이벤트로 판단"). 숫자가 반영 전 값일 수 있음을 말한다.
 */
export const STATISTICS_PENDING_NOTICE =
  "처리 중: 아직 반영되지 않은 트랜잭션이 있어 아래 건수는 반영 전 값일 수 있습니다. 반영되면 다시 집계됩니다.";

/**
 * 상태별 신청 건수(숫자 칸)와 장비별 발급 건수 표. 좁은 화면은 위아래, 넓은 화면(1200px 이상)은
 * 왼쪽 숫자 칸·오른쪽 표로 나란히 두어 1440×900 화면에서 표가 첫 화면 안에 들게 한다.
 */
export function Statistics() {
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
            {STATISTICS_PENDING_NOTICE}
          </p>
        )}
        <div className={styles.columns}>
          <PageSection title="상태별 신청 건수" titleId="statistics-requests">
            <dl className={`${records.statGrid} ${styles.statGrid}`}>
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
                            <span className={`${feedback.tag} ${feedback.tagNeutral}`}>
                              대여 중
                            </span>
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
        </div>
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
