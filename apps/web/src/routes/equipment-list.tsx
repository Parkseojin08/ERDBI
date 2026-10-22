import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { categoryLabel } from "../features/categories/categories.ts";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";
import equipmentList from "./equipment-list.module.css";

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
    <section className={`${layout.card} ${layout.stack}`}>
      <div className={layout.titleRow}>
        <h1>장비 목록</h1>
        {isAdmin && (
          <Link to="/admin" search={{ section: "equipment" }} className={controls.buttonLink}>
            장비 등록
          </Link>
        )}
      </div>
      <form className={equipmentList.searchRow} onSubmit={handleSearch}>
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
            className={controls.secondary}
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
        <div className={layout.stack}>
          <p className={feedback.error} role="alert">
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
          <p className={records.empty}>
            {q === ""
              ? isAdmin
                ? "아직 등록된 장비가 없습니다. 장비 등록으로 첫 장비를 추가하세요."
                : "아직 등록된 장비가 없습니다. 관리자가 장비를 등록하면 여기에 나타납니다."
              : `"${q}"에 맞는 장비가 없습니다. 다른 이름으로 검색하거나 검색 해제를 눌러 보세요.`}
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
                <li key={item.id} className={records.row}>
                  <EquipmentPhoto id={item.id} name={item.name} hasPhoto={item.hasPhoto} />
                  <div className={records.rowBody}>
                    <Link to="/equipment/$id" params={{ id: item.id }} className={records.rowTitle}>
                      {item.name}
                    </Link>
                    <span className={`${feedback.muted} ${feedback.hint}`}>
                      분류 {categoryLabel(item.categoryName)}
                    </span>
                    <span
                      className={`${feedback.tag} ${item.available ? feedback.tagOk : feedback.tagNeutral}`}
                    >
                      {item.available ? "대여 가능" : "대여 불가"}
                    </span>
                    {item.pending && (
                      <span className={`${feedback.tag} ${feedback.tagPending}`}>처리 중</span>
                    )}
                  </div>
                  {item.available ? (
                    <Link
                      to="/equipment/$id/request"
                      params={{ id: item.id }}
                      className={`${controls.buttonLink} ${controls.secondary}`}
                    >
                      신청
                    </Link>
                  ) : (
                    <button type="button" className={controls.secondary} disabled>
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
