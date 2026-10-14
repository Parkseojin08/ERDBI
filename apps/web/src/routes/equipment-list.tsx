import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";

const route = getRouteApi("/");

/** 장비 목록(첫 화면). 장비명 검색과 대여 가능 여부를 보인다. */
export function EquipmentListPage() {
  return <RegisteredGate>{(me) => <EquipmentList isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function EquipmentList({ isAdmin }: { isAdmin: boolean }) {
  const { q = "", page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const [input, setInput] = useState(q);

  const list = useQuery({
    queryKey: ["equipment", "list", { q, page }],
    queryFn: () => api.listEquipment({ q: q === "" ? undefined : q, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const next = input.trim();
    void navigate({ search: next === "" ? {} : { q: next } });
  }

  return (
    <section className="card stack">
      <div className="title-row">
        <h1>장비 목록</h1>
        {isAdmin && (
          <Link to="/equipment/new" className="button-link">
            장비 등록
          </Link>
        )}
      </div>
      <form className="search-row" onSubmit={handleSearch}>
        <input
          type="search"
          name="q"
          value={input}
          placeholder="장비명"
          aria-label="장비명 검색"
          onChange={(event) => {
            setInput(event.target.value);
          }}
        />
        <button type="submit">검색</button>
        {q !== "" && (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setInput("");
              void navigate({ search: {} });
            }}
          >
            검색 해제
          </button>
        )}
      </form>

      {list.isPending && <p>장비 목록을 불러오는 중입니다.</p>}
      {list.isError && (
        <div className="stack">
          <p className="error" role="alert">
            장비 목록을 불러오지 못했습니다. {describeError(list.error)}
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
          <p className="muted">
            {q === "" ? "등록된 장비가 없습니다." : `"${q}"에 맞는 장비가 없습니다.`}
          </p>
        ) : (
          <>
            {list.data.syncPending && (
              <p className="notice" role="status">
                전체 처리 중
              </p>
            )}
            <ul className="rows">
              {list.data.items.map((item) => (
                <li key={item.id} className="row">
                  <EquipmentPhoto id={item.id} name={item.name} hasPhoto={item.hasPhoto} />
                  <div className="row-body">
                    <Link to="/equipment/$id" params={{ id: item.id }} className="row-title">
                      {item.name}
                    </Link>
                    <span className={item.available ? "tag tag-ok" : "tag tag-no"}>
                      {item.available ? "대여 가능" : "대여 불가"}
                    </span>
                    {item.pending && <span className="tag">처리 중</span>}
                  </div>
                  {item.available ? (
                    <Link
                      to="/equipment/$id/request"
                      params={{ id: item.id }}
                      className="button-link secondary"
                    >
                      신청
                    </Link>
                  ) : (
                    <button type="button" className="secondary" disabled>
                      대여 불가
                    </button>
                  )}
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
