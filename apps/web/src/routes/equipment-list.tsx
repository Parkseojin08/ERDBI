import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { EquipmentStatusTags } from "../components/equipment-status-tags.tsx";
import { MenuIcon } from "../components/menu-icon.tsx";
import { Page, PageBody, PageFooter, PageHeader, PageNotes, Toolbar } from "../components/page.tsx";
import { Pager } from "../components/pager.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import table from "../components/ui/table.module.css";
import { categoryLabel } from "../features/categories/categories.ts";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";
import { PAGE_SIZE } from "../lib/pagination.ts";
import equipmentList from "./equipment-list.module.css";

const route = getRouteApi("/");

/** 장비 목록(첫 화면). 장비명 검색과 대여 가능 여부를 보인다. 관리자에게는 사용 중지 장비에 "사용 중지"를 더 보인다. */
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

  const searchForm = (
    <search className={equipmentList.search}>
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
        <button type="submit" className={controls.secondary}>
          <MenuIcon name="search" className={controls.icon} />
          검색
        </button>
        {q !== "" && (
          <button
            type="button"
            className={controls.ghost}
            onClick={() => {
              setInput("");
              void navigate({ search: {} });
            }}
          >
            검색 해제
          </button>
        )}
      </form>
    </search>
  );

  return (
    <Page labelledBy="equipment-list-title">
      <PageHeader
        title="장비 목록"
        titleId="equipment-list-title"
        summary={list.data ? `전체 ${list.data.total}건` : undefined}
        aside={searchForm}
      />
      {isAdmin && (
        <Toolbar>
          <Link
            to="/admin"
            search={{ section: "equipment" }}
            className={`${controls.buttonLink} ${controls.ghost}`}
          >
            <MenuIcon name="plus" className={controls.icon} />
            장비 등록
          </Link>
        </Toolbar>
      )}

      {list.isPending && (
        <PageBody>
          <p role="status">장비 목록을 불러오는 중입니다.</p>
        </PageBody>
      )}
      {list.isError && (
        <PageBody>
          <p className={feedback.error} role="alert">
            장비 목록을 불러오지 못했습니다. {describeError(list.error)}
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
              {q === ""
                ? isAdmin
                  ? "아직 등록된 장비가 없습니다. 장비 등록으로 첫 장비를 추가하세요."
                  : "아직 등록된 장비가 없습니다. 관리자가 장비를 등록하면 여기에 나타납니다."
                : `"${q}"에 맞는 장비가 없습니다. 다른 이름으로 검색하거나 검색 해제를 눌러 보세요.`}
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
            <div className={table.wrap}>
              <table className={table.table}>
                <caption className={feedback.srOnly}>장비 목록</caption>
                <thead>
                  <tr>
                    <th scope="col" className={table.shrink}>
                      사진
                    </th>
                    <th scope="col">장비명</th>
                    <th scope="col">분류</th>
                    <th scope="col">상태</th>
                    <th scope="col" className={table.shrink}>
                      신청
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((item) => (
                    <tr key={item.id}>
                      <td className={`${table.shrink} ${table.lead}`}>
                        <EquipmentPhoto
                          id={item.id}
                          name={item.name}
                          hasPhoto={item.hasPhoto}
                          size="thumb"
                        />
                      </td>
                      <td className={table.primary}>
                        <Link
                          to="/equipment/$id"
                          params={{ id: item.id }}
                          className={table.titleLink}
                        >
                          {item.name}
                        </Link>
                      </td>
                      <td className={table.muted}>
                        <span className={table.cellLabel}>분류</span>
                        {categoryLabel(item.categoryName)}
                      </td>
                      <td>
                        <span className={table.tags}>
                          <EquipmentStatusTags item={item} />
                        </span>
                      </td>
                      <td className={`${table.shrink} ${table.end}`}>
                        <span className={table.rowActions}>
                          {item.available ? (
                            <Link
                              to="/equipment/$id/request"
                              params={{ id: item.id }}
                              className={`${controls.buttonLink} ${controls.secondary}`}
                              aria-label={`${item.name} 신청`}
                            >
                              신청
                            </Link>
                          ) : (
                            <button type="button" className={controls.secondary} disabled>
                              대여 불가
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
