// 장비 상태 태그(대여 가능·불가, 사용 중지, 처리 중). 글자가 상태를 알리고 색은 보조다.
// "사용 중지"는 관리자 응답(suspended 필드 있음)에만 나온다.

import feedback from "@/components/ui/feedback.module.css";
import {
  type EquipmentStatusInput,
  type EquipmentTagTone,
  equipmentStatusTags,
} from "./suspension.ts";

const toneClass: Record<EquipmentTagTone, string | undefined> = {
  ok: feedback.tagOk,
  neutral: feedback.tagNeutral,
  pending: feedback.tagPending,
};

export function EquipmentStatusTags({ item }: { item: EquipmentStatusInput }) {
  return (
    <>
      {equipmentStatusTags(item).map((tag) => (
        <span key={tag.label} className={`${feedback.tag} ${toneClass[tag.tone]}`}>
          {tag.label}
        </span>
      ))}
    </>
  );
}
