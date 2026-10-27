import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { pageForm } from "../../../components/page/page.tsx";
import feedback from "../../../components/ui/feedback.module.css";
import layout from "../../../components/ui/layout.module.css";
import { api } from "../../../lib/api-client.ts";
import { signupMaxLength } from "../../../lib/api-schema.ts";
import { ME_QUERY_KEY } from "../me.ts";
import {
  type SignupErrors,
  type SignupField,
  signUp,
  signupFields,
  signupInputProps,
  signupLabels,
} from "./signup.ts";

const emptyInput: Record<SignupField, string> = { name: "", department: "", contact: "" };

/** 가입 양식. 로그인했지만 가입 전인 지갑에 보인다(이름·부서·연락처). */
export function SignupForm() {
  const queryClient = useQueryClient();
  const [input, setInput] = useState(emptyInput);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setMessage(null);
    setErrors({});
    try {
      const result = await signUp(api, input);
      if (result.kind === "ok") {
        queryClient.setQueryData(ME_QUERY_KEY, result.me);
      } else if (result.kind === "invalid") {
        setErrors(result.errors);
      } else if (result.kind === "already-registered") {
        await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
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
    <form className={`${layout.stack} ${pageForm}`} onSubmit={handleSubmit} noValidate>
      <p className={feedback.muted}>
        처음 로그인한 지갑입니다. 이름·부서·연락처를 입력해 가입하세요. 가입한 뒤에는 오른쪽 위 지갑
        주소를 눌러 내 정보에서 고칠 수 있습니다.
      </p>
      {signupFields.map((field) => {
        const errorId = `signup-${field}-error`;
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
              disabled={busy}
              onChange={(event) => {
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
      <button type="submit" className={layout.selfStart} disabled={busy} aria-busy={busy}>
        가입
      </button>
    </form>
  );
}
