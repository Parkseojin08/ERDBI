import { Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageMessage } from "@/components/page/page.tsx";
import feedback from "@/components/ui/feedback.module.css";
import layout from "@/components/ui/layout.module.css";
import type { MeResponse } from "@/lib/api-schema.ts";
import { describeError } from "@/lib/error-messages.ts";
import { useMe } from "./me.ts";

type RegisteredMe = MeResponse & { registered: true };

/**
 * 가입한 사용자에게만 화면을 보인다. 로그인·가입 전이면 로그인 화면으로 보낸다.
 * 관리자 화면은 AdminGate를 쓴다(관리자 여부를 다시 받은 뒤에만 그린다).
 */
export function RegisteredGate({ children }: { children: (me: RegisteredMe) => ReactNode }) {
  const me = useMe();

  if (me.isPending) {
    return (
      <PageMessage busy>
        <p role="status">로그인 상태를 확인하는 중입니다.</p>
      </PageMessage>
    );
  }

  if (me.isError) {
    return (
      <PageMessage>
        <p className={feedback.error} role="alert">
          {describeError(me.error)}
        </p>
        <button
          type="button"
          className={layout.selfStart}
          onClick={() => {
            void me.refetch();
          }}
        >
          다시 확인
        </button>
      </PageMessage>
    );
  }

  const data = me.data;
  if (!data?.registered) return <Navigate to="/login" />;

  return <>{children({ ...data, registered: true })}</>;
}
