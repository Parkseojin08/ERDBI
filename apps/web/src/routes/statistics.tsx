// 통계 (관리자). 장비별 발급 건수·현재 대여 여부, 상태별 신청 건수를 보인다.
// 현재 대여 여부는 대여 중만이며 대여 가능 여부로 읽히지 않게 "대여 중"으로 보인다.
// 관리자 페이지의 "통계" 항목으로 보인다(접근 판정은 관리자 페이지의 AdminGate가 한다).
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { statusLabels } from "../features/requests/status.ts";
import { api } from "../lib/api-client.ts";
import { requestStatuses } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";

/** embedded면 관리자 페이지 안에 들어가므로 카드 없이 그리고 제목을 한 단계 낮춘다. */
export function Statistics({ embedded = false }: { embedded?: boolean }) {
  const frame = embedded ? layout.stack : `${layout.card} ${layout.stack}`;
  const Title = embedded ? "h2" : "h1";
  const Sub = embedded ? "h3" : "h2";
  const statistics = useQuery({
    queryKey: ["statistics"],
    queryFn: () => api.getStatistics(),
    retry: false,
  });

  if (statistics.isPending) {
    return (
      <section className={frame}>
        <p role="status">통계를 불러오는 중입니다.</p>
      </section>
    );
  }

  if (statistics.isError) {
    return (
      <section className={frame}>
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
      </section>
    );
  }

  const data = statistics.data;
  return (
    <section className={frame}>
      <Title>통계</Title>
      {data.syncPending && (
        <p className={feedback.notice} role="status">
          전체 처리 중
        </p>
      )}
      <Sub>장비별 발급 건수</Sub>
      {data.equipment.length === 0 ? (
        <p className={records.empty}>
          아직 등록된 장비가 없습니다. 장비를 등록하면 발급 건수가 여기에 집계됩니다.
        </p>
      ) : (
        <ul className={records.rows}>
          {data.equipment.map((row) => (
            <li key={row.equipmentId} className={records.row}>
              <div className={records.rowBody}>
                <div className={records.rowLine}>
                  <Link
                    to="/equipment/$id"
                    params={{ id: row.equipmentId }}
                    className={records.rowTitle}
                  >
                    {row.equipmentName}
                  </Link>
                  {row.rented && (
                    <span className={`${feedback.tag} ${feedback.tagNeutral}`}>대여 중</span>
                  )}
                </div>
              </div>
              <p className={records.figure}>
                <span className={records.figureValue}>{row.issuedCount}</span>
                <span className={feedback.muted}>건 발급</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <Sub>상태별 신청 건수</Sub>
      <dl className={records.statGrid}>
        {requestStatuses.map((status) => (
          <div key={status} className={records.statCell}>
            <dt>{statusLabels[status]}</dt>
            <dd>{data.requests[status]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
