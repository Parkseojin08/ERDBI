// 내 정보(프로필). 이름·부서·연락처를 고치고, 회원 탈퇴를 한다.
// 지갑 주소는 표시만 한다(지갑 등록·변경·해제 기능은 없다).
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../components/confirm-dialog/confirm-dialog.tsx";
import { Page, PageBody, PageHeader, PageSection, pageForm } from "../components/page/page.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import controls from "../components/ui/controls.module.css";
import feedback from "../components/ui/feedback.module.css";
import layout from "../components/ui/layout.module.css";
import records from "../components/ui/records.module.css";
import { ME_QUERY_KEY } from "../features/auth/me.ts";
import { saveProfile } from "../features/auth/profile.ts";
import { withdrawSession } from "../features/auth/session.ts";
import {
  type SignupErrors,
  type SignupField,
  signupFields,
  signupInputProps,
  signupLabels,
} from "../features/auth/signup/signup.ts";
import { api } from "../lib/api-client.ts";
import { type MeResponse, signupMaxLength } from "../lib/api-schema.ts";

export function ProfilePage() {
  return <RegisteredGate>{(me) => <Profile me={me} />}</RegisteredGate>;
}

function Profile({ me }: { me: MeResponse }) {
  return (
    <Page labelledBy="profile-title">
      <PageHeader title="내 정보" titleId="profile-title" />
      <PageBody>
        <dl className={records.info}>
          <dt>지갑 주소</dt>
          <dd>
            <span className={records.address}>{me.address}</span>
            <br />
            <span className={`${feedback.muted} ${feedback.hint}`}>
              로그인한 지갑입니다. 지갑 주소는 바꿀 수 없습니다.
            </span>
          </dd>
          <dt>권한</dt>
          <dd>{me.isAdmin ? "관리자" : "대여자"}</dd>
        </dl>
        <ProfileForm initial={me.user} />
        <WithdrawBlock />
      </PageBody>
    </Page>
  );
}

function ProfileForm({ initial }: { initial: MeResponse["user"] }) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState<Record<SignupField, string>>({
    name: initial?.name ?? "",
    department: initial?.department ?? "",
    contact: initial?.contact ?? "",
  });
  const [errors, setErrors] = useState<SignupErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setSaved(false);
    setErrors({});
    try {
      const result = await saveProfile(api, input);
      if (result.kind === "ok") {
        setInput(result.profile);
        // 화면의 다른 자리도 API 값으로 다시 받는다.
        await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
        setSaved(true);
      } else if (result.kind === "invalid") {
        setErrors(result.errors);
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  return (
    <PageSection title="정보 수정" titleId="profile-edit">
      <form
        className={`${layout.stack} ${pageForm}`}
        onSubmit={handleSubmit}
        noValidate
        aria-labelledby="profile-edit"
      >
        {signupFields.map((field) => {
          const errorId = `profile-${field}-error`;
          return (
            <label key={field}>
              {signupLabels[field]}
              <input
                name={field}
                value={input[field]}
                maxLength={signupMaxLength[field] * 2}
                {...signupInputProps[field]}
                aria-invalid={errors[field] ? "true" : "false"}
                aria-describedby={errors[field] ? errorId : undefined}
                readOnly={busy}
                onChange={(event) => {
                  setSaved(false);
                  setInput({ ...input, [field]: event.target.value });
                }}
              />
              {errors[field] && (
                <span id={errorId} className={feedback.fieldError} role="alert">
                  {errors[field]}
                </span>
              )}
            </label>
          );
        })}
        {message && (
          <p className={feedback.error} role="alert">
            {message}
          </p>
        )}
        {saved && (
          <p className={feedback.notice} role="status">
            내 정보를 저장했습니다.
          </p>
        )}
        <div className={layout.actions}>
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "저장하는 중" : "저장"}
          </button>
        </div>
      </form>
    </PageSection>
  );
}

function WithdrawBlock() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await withdrawSession();
      // 성공하면 로그인 상태가 비워져 로그인 화면으로 돌아간다(이 화면은 사라진다).
      if (result.kind === "failed") setError(result.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageSection title="회원 탈퇴" titleId="profile-withdraw" tone="danger">
      <p className={feedback.muted}>
        탈퇴하면 로그아웃되고 이 지갑으로는 로그인 외 기능을 쓸 수 없습니다. 신청·배지 이력은
        남습니다. 같은 지갑으로 다시 로그인하면 계정이 복구됩니다.
      </p>
      {error && !open && (
        <p className={feedback.error} role="alert">
          {error}
        </p>
      )}
      <div className={layout.actions}>
        <button
          type="button"
          className={controls.danger}
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          회원 탈퇴
        </button>
      </div>
      <ConfirmDialog
        open={open}
        title="회원 탈퇴할까요?"
        confirmLabel="탈퇴"
        busyLabel="탈퇴하는 중"
        busy={busy}
        error={error}
        onConfirm={() => {
          void confirm();
        }}
        onCancel={() => {
          setOpen(false);
        }}
      >
        <p>탈퇴하면 바로 로그아웃됩니다. 신청·배지 이력은 지워지지 않습니다.</p>
        <p>같은 지갑으로 다시 로그인하면 계정이 복구됩니다.</p>
      </ConfirmDialog>
    </PageSection>
  );
}
