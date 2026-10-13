import { Navigate } from "@tanstack/react-router";
import { useMe } from "../features/auth/me.ts";
import { describeError } from "../lib/error-messages.ts";

/**
 * 로그인 뒤 첫 화면. 3단계에는 기능 화면이 없어 GET /api/me의 값을 보인다.
 * 로그인·가입 전이면 로그인 화면으로 보낸다.
 */
export function HomePage() {
  const me = useMe();

  if (me.isPending) {
    return (
      <section className="card">
        <p>로그인 상태를 확인하는 중입니다.</p>
      </section>
    );
  }

  if (me.isError) {
    return (
      <section className="card stack">
        <p className="error" role="alert">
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

  if (!me.data?.registered || !me.data.user) {
    return <Navigate to="/login" />;
  }

  const { address, isAdmin, user } = me.data;
  return (
    <section className="card">
      <h1>내 정보</h1>
      <dl className="info">
        <dt>이름</dt>
        <dd>{user.name}</dd>
        <dt>부서</dt>
        <dd>{user.department}</dd>
        <dt>연락처</dt>
        <dd>{user.contact}</dd>
        <dt>지갑 주소</dt>
        <dd className="address">{address}</dd>
        <dt>권한</dt>
        <dd>{isAdmin ? "관리자" : "대여자"}</dd>
      </dl>
    </section>
  );
}
