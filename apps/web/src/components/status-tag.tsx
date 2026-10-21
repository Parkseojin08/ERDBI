// 신청 상태 태그. 글자(화면 표기)가 상태를 알리고, 색은 구분을 돕는 보조다(색만으로 전달하지 않는다).
import { statusLabels } from "../features/requests/status.ts";
import type { RequestStatus } from "../lib/api-schema.ts";
import feedback from "./ui/feedback.module.css";

const toneClass: Record<RequestStatus, string | undefined> = {
  REQUESTED: feedback.tagRequested,
  ISSUED: feedback.tagIssued,
  RENTED: feedback.tagRented,
  RETURNED: feedback.tagReturned,
};

export function StatusTag({ status }: { status: RequestStatus }) {
  return <span className={`${feedback.tag} ${toneClass[status]}`}>{statusLabels[status]}</span>;
}
