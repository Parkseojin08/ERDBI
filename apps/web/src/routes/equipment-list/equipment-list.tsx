import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { EquipmentPhoto } from "../../components/equipment-photo/equipment-photo.tsx";
import { EquipmentStatusTags } from "../../components/equipment-status-tags.tsx";
import { MenuIcon } from "../../components/menu/menu-icon.tsx";
import {
  Page,
  PageBody,
  PageFooter,
  PageHeader,
  PageNotes,
  pageField,
  Toolbar,
} from "../../components/page/page.tsx";
import { Pager } from "../../components/pager/pager.tsx";
import { RegisteredGate } from "../../components/registered-gate.tsx";
import controls from "../../components/ui/controls.module.css";
import feedback from "../../components/ui/feedback.module.css";
import layout from "../../components/ui/layout.module.css";
import records from "../../components/ui/records.module.css";
import table from "../../components/ui/table.module.css";
import { CATEGORIES_QUERY_KEY, categoryLabel } from "../../features/categories/categories.ts";
import {
  ALL_CATEGORIES,
  categoryFilterOptions,
  emptyEquipmentMessage,
  searchWithCategory,
} from "../../features/equipment/category-filter.ts";
import { api } from "../../lib/api-client.ts";
import type { EquipmentAdminListItem, EquipmentListItem } from "../../lib/api-schema.ts";
import { describeError } from "../../lib/error-messages.ts";
import { PAGE_SIZE } from "../../lib/pagination.ts";
import equipmentList from "./equipment-list.module.css";

const route = getRouteApi("/");

/** 장비 목록(첫 화면). 장비명 검색·분류 거름과 대여 가능 여부를 보인다. 관리자에게는 사용 중지 장비에 "사용 중지"를 더 보인다. */
export function EquipmentListPage() {
  return <RegisteredGate>{(me) => <EquipmentList isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function EquipmentList({ isAdmin }: { isAdmin: boolean }) {
  const { q = "", categoryId, page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const [input, setInput] = useState(q);

  const list = useQuery({
    queryKey: ["equipment", "list", { q, categoryId: categoryId ?? null, page }],
    queryFn: () =>
      api.listEquipment({ q: q === "" ? undefined : q, categoryId, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const next = input.trim();
    // 검색하면 1쪽으로 돌아가고 고른 분류는 그대로 둔다.
    void navigate({
      search: {
        ...(next === "" ? {} : { q: next }),
        ...(categoryId === undefined ? {} : { categoryId }),
      },
    });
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
              void navigate({ search: categoryId === undefined ? {} : { categoryId } });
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
        aside={
          <>
            <CategoryFilter
              value={categoryId}
              onChange={(next) => {
                // 분류를 바꾸면 1쪽으로 돌아가고 검색어는 그대로 둔다.
                void navigate({ search: (prev) => searchWithCategory(prev, next) });
              }}
            />
            {searchForm}
          </>
        }
      />
      {isAdmin && (
        <Toolbar>
          <Link to="/equipment/new" className={`${controls.buttonLink} ${controls.ghost}`}>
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
            <p className={records.empty}>{emptyEquipmentMessage({ q, categoryId, isAdmin })}</p>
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
            <EquipmentTable items={list.data.items} />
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
 * 장비 목록 표. 사진과 장비명은 모두 장비 상세로 가는 링크다.
 * 사진 링크는 마우스·터치용이라 탭 순서와 보조 기술에서 빼고(tabIndex -1, aria-hidden),
 * 키보드·보조 기술 사용자는 같은 행의 장비명 링크로 같은 상세에 간다.
 */
export function EquipmentTable({
  items,
}: {
  items: readonly (EquipmentListItem | EquipmentAdminListItem)[];
}) {
  return (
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
          {items.map((item) => (
            <tr key={item.id}>
              <td className={`${table.shrink} ${table.lead}`}>
                <Link
                  to="/equipment/$id"
                  params={{ id: item.id }}
                  className={equipmentList.photoLink}
                  tabIndex={-1}
                  aria-hidden="true"
                >
                  <EquipmentPhoto
                    id={item.id}
                    name={item.name}
                    hasPhoto={item.hasPhoto}
                    size="thumb"
                  />
                </Link>
              </td>
              <td className={table.primary}>
                <Link to="/equipment/$id" params={{ id: item.id }} className={table.titleLink}>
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
  );
}

/**
 * 장비 목록의 분류 select. 옵션은 "전체", GET /api/equipment-categories의 분류(이름순), "미분류"다.
 * 분류 목록을 받지 못해도 select는 감추지 않고 "전체"만 두고 안내한다.
 */
function CategoryFilter({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (next: string) => void;
}) {
  const categories = useQuery({
    queryKey: CATEGORIES_QUERY_KEY,
    queryFn: () => api.listCategories(),
    retry: false,
  });
  const options = categoryFilterOptions(categories.data?.items, value);

  return (
    <div className={layout.filterGroup}>
      <label className={pageField}>
        분류
        <select
          name="categoryId"
          value={value ?? ALL_CATEGORIES}
          aria-describedby={categories.isError ? "category-filter-error" : undefined}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {categories.isError && (
        <>
          <span id="category-filter-error" className={feedback.fieldError} role="alert">
            분류 목록을 불러오지 못했습니다. {describeError(categories.error)}
          </span>
          <button
            type="button"
            className={controls.ghost}
            disabled={categories.isFetching}
            aria-busy={categories.isFetching}
            onClick={() => {
              void categories.refetch();
            }}
          >
            다시 불러오기
          </button>
        </>
      )}
    </div>
  );
}
