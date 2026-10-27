import { createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router";
import { adminLegacyTarget } from "./features/admin/admin-redirect.ts";
import { parseEquipmentSearch } from "./features/equipment/search.ts";
import { parseRequestSearch } from "./features/requests/status/status.ts";
import { AdminCategoriesPage } from "./routes/admin-categories/admin-categories.tsx";
import { EquipmentDetailPage } from "./routes/equipment-detail/equipment-detail.tsx";
import { EquipmentEditPage, EquipmentNewPage } from "./routes/equipment-edit.tsx";
import { EquipmentListPage } from "./routes/equipment-list/equipment-list.tsx";
import { LoginPage } from "./routes/login.tsx";
import { ProfilePage } from "./routes/profile.tsx";
import { RequestDetailPage } from "./routes/request-detail.tsx";
import { RequestListPage } from "./routes/request-list.tsx";
import { RequestNewPage } from "./routes/request-new.tsx";
import { RootLayout } from "./routes/root-layout/root-layout.tsx";
import { StatisticsPage } from "./routes/statistics/statistics.tsx";
import { parseSearch, stringifySearch } from "./search-serialization.ts";

// 경로는 코드로 등록한다. 장비 목록이 로그인 뒤 첫 화면이다.
const rootRoute = createRootRoute({ component: RootLayout });

const equipmentListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: parseEquipmentSearch,
  component: EquipmentListPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

// 관리자 기능은 사이드바 메뉴 세 화면이다(장비 분류 관리, 장비 등록, 통계). 각 화면이 AdminGate로 권한을 확인한다.
// 예전 관리자 통합 페이지 주소(/admin, /admin?section=...)는 해당 화면으로 보낸다(하위 호환).
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  beforeLoad: ({ search }) => {
    throw redirect({ to: adminLegacyTarget(search as Record<string, unknown>), replace: true });
  },
});

const adminCategoriesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/categories",
  component: AdminCategoriesPage,
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/profile",
  component: ProfilePage,
});

// 장비 등록. "/equipment/new"가 "/equipment/$id"보다 먼저 맞도록 정적 경로로 둔다(라우터가 정적 경로를 우선한다).
const equipmentNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/equipment/new",
  component: EquipmentNewPage,
});

const equipmentDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/equipment/$id",
  component: EquipmentDetailPage,
});

const equipmentEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/equipment/$id/edit",
  component: EquipmentEditPage,
});

const requestListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/requests",
  validateSearch: parseRequestSearch,
  component: RequestListPage,
});

const requestNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/equipment/$id/request",
  component: RequestNewPage,
});

const requestDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/requests/$id",
  component: RequestDetailPage,
});

const statisticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/statistics",
  component: StatisticsPage,
});

const routeTree = rootRoute.addChildren([
  equipmentListRoute,
  loginRoute,
  adminRoute,
  adminCategoriesRoute,
  profileRoute,
  equipmentNewRoute,
  equipmentDetailRoute,
  equipmentEditRoute,
  requestListRoute,
  requestNewRoute,
  requestDetailRoute,
  statisticsRoute,
]);

// 주소 검색 값은 기본 방식(JSON)으로 읽고 쓰고, 장비 목록의 categoryId만 따옴표 없이 쓴다(?categoryId=3).
export const router = createRouter({ routeTree, parseSearch, stringifySearch });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
