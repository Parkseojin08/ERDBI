import { createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router";
import { RootLayout } from "./components/root-layout.tsx";
import { parseAdminSearch } from "./features/admin/admin-search.ts";
import { parseEquipmentSearch } from "./features/equipment/search.ts";
import { parseRequestSearch } from "./features/requests/status.ts";
import { AdminPage } from "./routes/admin.tsx";
import { EquipmentDetailPage } from "./routes/equipment-detail.tsx";
import { EquipmentEditPage } from "./routes/equipment-edit.tsx";
import { EquipmentListPage } from "./routes/equipment-list.tsx";
import { LoginPage } from "./routes/login.tsx";
import { ProfilePage } from "./routes/profile.tsx";
import { RequestDetailPage } from "./routes/request-detail.tsx";
import { RequestListPage } from "./routes/request-list.tsx";
import { RequestNewPage } from "./routes/request-new.tsx";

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

// 관리자 기능은 관리자 페이지 하나에 모은다(?section=으로 표시할 내용을 고른다).
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  validateSearch: parseAdminSearch,
  component: AdminPage,
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/profile",
  component: ProfilePage,
});

// 예전 관리자 화면 주소는 관리자 페이지의 해당 항목으로 보낸다.
// "/equipment/new"가 "/equipment/$id"보다 먼저 맞도록 정적 경로를 따로 둔다(라우터가 정적 경로를 우선한다).
const equipmentNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/equipment/new",
  beforeLoad: () => {
    throw redirect({ to: "/admin", search: { section: "equipment" }, replace: true });
  },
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
  beforeLoad: () => {
    throw redirect({ to: "/admin", search: { section: "statistics" }, replace: true });
  },
});

const routeTree = rootRoute.addChildren([
  equipmentListRoute,
  loginRoute,
  adminRoute,
  profileRoute,
  equipmentNewRoute,
  equipmentDetailRoute,
  equipmentEditRoute,
  requestListRoute,
  requestNewRoute,
  requestDetailRoute,
  statisticsRoute,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
