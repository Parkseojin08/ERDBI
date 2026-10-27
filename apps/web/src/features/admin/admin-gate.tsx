import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Page, PageBody, PageHeader, PageMessage } from "@/components/page/page.tsx";
import controls from "@/components/ui/controls.module.css";
import feedback from "@/components/ui/feedback.module.css";
import layout from "@/components/ui/layout.module.css";
import { meQueryOptions } from "@/features/auth/me.ts";
import { describeError } from "@/lib/error-messages.ts";
import { decideAdminAccess, type RegisteredMe } from "./admin-access.ts";

/**
 * 관리자에게만 children을 그린다. 관리자 여부는 GET /api/me의 isAdmin이다(메뉴와 같은 경로).
 * 화면을 열 때마다 내 정보를 다시 받고, 그 결과가 오기 전에는 관리자 화면을 그리지 않는다.
 * children이 그려지지 않으면 그 안의 관리자 데이터 요청도 나가지 않는다.
 * 최종 권한 검사는 API가 요청마다 한다.
 */
export function AdminGate({ children }: { children: (me: RegisteredMe) => ReactNode }) {
  const me = useQuery({ ...meQueryOptions, refetchOnMount: "always" });
  const access = decideAdminAccess({
    checked: me.isFetchedAfterMount,
    error: me.error,
    me: me.data,
  });

  switch (access.kind) {
    case "checking":
      return (
        <PageMessage busy>
          <p role="status">관리자 권한을 확인하는 중입니다.</p>
        </PageMessage>
      );
    case "login":
      return <Navigate to="/login" />;
    case "failed":
      return (
        <Page labelledBy="admin-gate-title">
          <PageHeader title="권한을 확인하지 못했습니다" titleId="admin-gate-title" />
          <PageBody>
            <p className={feedback.error} role="alert">
              관리자 여부를 확인하지 못했습니다. 권한이 없다는 뜻은 아닙니다.{" "}
              {describeError(access.error)}
            </p>
            <div className={layout.actions}>
              <button
                type="button"
                disabled={me.isFetching}
                aria-busy={me.isFetching}
                onClick={() => {
                  void me.refetch();
                }}
              >
                {me.isFetching ? "확인하는 중" : "다시 확인"}
              </button>
              <Link to="/" className={controls.textLink}>
                홈으로
              </Link>
            </div>
          </PageBody>
        </Page>
      );
    case "denied":
      return (
        <Page labelledBy="admin-gate-title">
          <PageHeader title="접근 권한이 없습니다" titleId="admin-gate-title" />
          <PageBody>
            <p className={feedback.error} role="alert">
              이 화면은 관리자만 쓸 수 있습니다. 관리자 지갑으로 로그인했는지 확인하세요.
            </p>
            <Link to="/" className={`${controls.buttonLink} ${layout.selfStart}`}>
              홈으로
            </Link>
          </PageBody>
        </Page>
      );
  }
  return <>{children(access.me)}</>;
}
