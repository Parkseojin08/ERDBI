// 관리자 페이지(통합). 머리의 select로 표시할 내용을 고른다. 첫 항목은 장비 분류 관리다.
// 관리자가 아니면 AdminGate가 관리자 화면 대신 안내를 보이고, 아래 내용(과 그 데이터 요청)은 그리지 않는다.
import { getRouteApi } from "@tanstack/react-router";
import { AdminGate } from "../components/admin-gate.tsx";
import { Page, PageHeader, pageField } from "../components/page.tsx";
import {
  type AdminSection,
  adminSectionLabels,
  adminSections,
  defaultAdminSection,
} from "../features/admin/admin-search.ts";
import { CategoryManager } from "./admin-categories.tsx";
import { EquipmentForm } from "./equipment-edit.tsx";
import { Statistics } from "./statistics.tsx";

const route = getRouteApi("/admin");

export function AdminPage() {
  return <AdminGate>{() => <Admin />}</AdminGate>;
}

function isAdminSection(value: string): value is AdminSection {
  return adminSections.some((section) => section === value);
}

function Admin() {
  const { section = defaultAdminSection } = route.useSearch();
  const navigate = route.useNavigate();

  return (
    <Page labelledBy="admin-title">
      <PageHeader
        title="관리자 페이지"
        titleId="admin-title"
        aside={
          <label className={pageField}>
            표시할 내용
            <select
              value={section}
              onChange={(event) => {
                const value = event.target.value;
                if (!isAdminSection(value)) return;
                void navigate({ search: value === defaultAdminSection ? {} : { section: value } });
              }}
            >
              {adminSections.map((value) => (
                <option key={value} value={value}>
                  {adminSectionLabels[value]}
                </option>
              ))}
            </select>
          </label>
        }
      />
      {section === "categories" && <CategoryManager />}
      {section === "equipment" && <EquipmentForm current={null} embedded />}
      {section === "statistics" && <Statistics embedded />}
    </Page>
  );
}
