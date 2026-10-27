// 신청 상태 태그. 글자(화면 표기)가 상태를 알리고, 색은 구분을 돕는 보조다(색만으로 전달하지 않는다).

import feedback from "@/components/ui/feedback.module.css";
import type { RequestStatus } from "@/lib/api-schema.ts";
import { statusLabels } from "./status.ts";

const toneClass: Record<RequestStatus, string | undefined> = {
  REQUESTED: feedback.tagInfo,
  ISSUED: feedback.tagInfo,
  RENTED: feedback.tagOk,
  RETURNED: feedback.tagNeutral,
};

export function StatusTag({ status }: { status: RequestStatus }) {
  return <span className={`${feedback.tag} ${toneClass[status]}`}>{statusLabels[status]}</span>;
}
