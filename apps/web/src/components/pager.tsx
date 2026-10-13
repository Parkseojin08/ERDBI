import { lastPage } from "../lib/pagination.ts";

/** 이전·다음 쪽 이동. 쪽 번호는 1부터다. */
export function Pager({
  page,
  size,
  total,
  onPage,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const last = lastPage(total, size);
  return (
    <div className="pager">
      <button
        type="button"
        className="secondary"
        disabled={page <= 1}
        onClick={() => {
          onPage(page - 1);
        }}
      >
        이전
      </button>
      <span className="muted">
        {page} / {last}쪽 (전체 {total}건)
      </span>
      <button
        type="button"
        className="secondary"
        disabled={page >= last}
        onClick={() => {
          onPage(page + 1);
        }}
      >
        다음
      </button>
    </div>
  );
}
