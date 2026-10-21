// 화면 공통 자리의 처리 중 트랜잭션 표시. 해시만 보관하므로 판정은 해시마다 확인한다.
// 반영됨·실패 안내도 함께 보인다. 안내는 저장하지 않는다.
import { useTxNotices } from "../tx/notices.ts";
import { TX_FAILED_MESSAGE } from "../tx/revert.ts";
import { useTxHashes, useTxStatus } from "../tx/use-transactions.ts";
import controls from "./ui/controls.module.css";
import feedback from "./ui/feedback.module.css";
import records from "./ui/records.module.css";

function PendingRow({ hash }: { hash: string }) {
  const status = useTxStatus(hash);
  return (
    <li>
      <span className={records.address} title={hash}>
        {hash.slice(0, 10)}…{hash.slice(-8)}
      </span>{" "}
      {status.isError ? (
        <>
          상태를 확인할 수 없습니다.{" "}
          <button
            type="button"
            className={controls.secondary}
            onClick={() => {
              void status.refetch();
            }}
          >
            다시 확인
          </button>
        </>
      ) : (
        "처리 중"
      )}
    </li>
  );
}

/** 모든 화면의 바깥 틀에 두는 처리 중·판정 안내. 처리 중인 해시가 없으면 아무것도 보이지 않는다. */
export function PendingTransactions() {
  const hashes = useTxHashes();
  const notices = useTxNotices();
  if (hashes.length === 0 && notices.length === 0) return null;
  return (
    <div className={feedback.banner} role="status">
      {hashes.length > 0 && (
        <>
          <p>처리 중인 트랜잭션 {hashes.length}건</p>
          <ul className={records.rows}>
            {hashes.map((hash) => (
              <PendingRow key={hash} hash={hash} />
            ))}
          </ul>
        </>
      )}
      {notices.map((notice) => (
        <p key={notice.hash}>
          {notice.kind === "confirmed" ? (
            "반영됐습니다."
          ) : (
            <>
              {TX_FAILED_MESSAGE} <span className={records.address}>{notice.hash}</span>
            </>
          )}
        </p>
      ))}
    </div>
  );
}
