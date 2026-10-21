import { Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useMe } from "../features/auth/me.ts";
import type { MeResponse } from "../lib/api-schema.ts";
import { describeError } from "../lib/error-messages.ts";
import feedback from "./ui/feedback.module.css";
import layout from "./ui/layout.module.css";

type RegisteredMe = MeResponse & { registered: true };

/**
 * 가입한 사용자에게만 화면을 보인다. 로그인·가입 전이면 로그인 화면으로 보낸다.
 * 관리자 화면이면 admin을 켠다. 권한 검사는 API가 요청마다 하고, 여기서는 안내만 한다.
 */
export function RegisteredGate({
  admin = false,
  children,
}: {
  admin?: boolean;
  children: (me: RegisteredMe) => ReactNode;
}) {
  const me = useMe();

  if (me.isPending) {
    return (
      <section className={layout.card}>
        <p>로그인 상태를 확인하는 중입니다.</p>
      </section>
    );
  }

  if (me.isError) {
    return (
      <section className={`${layout.card} ${layout.stack}`}>
        <p className={feedback.error} role="alert">
          {describeError(me.error)}
        </p>
        <button
          type="button"
          onClick={() => {
            void me.refetch();
          }}
        >
          다시 확인
        </button>
      </section>
    );
  }

  const data = me.data;
  if (!data?.registered) return <Navigate to="/login" />;

  if (admin && !data.isAdmin) {
    return (
      <section className={layout.card}>
        <p className={feedback.error} role="alert">
          관리자만 쓸 수 있는 화면입니다.
        </p>
      </section>
    );
  }

  return <>{children({ ...data, registered: true })}</>;
}
