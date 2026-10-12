// @erbdi/contracts의 입구. 수집기·API·웹은 여기서 ABI를 가져온다(구현 계획 4절).
export { erbdiBadgeAbi } from "./abi.ts";

/**
 * 컨트랙트의 배지 상태 값(`getBadge`의 status, 에러 인자의 status).
 * 0은 배지가 없다는 뜻으로만 쓴다(스마트 계약 설계 6절). 수집기 문서 4.3의 상태 코드와 이름이 같다:
 * Issued = ISSUED(수령 전 승인), Rented = RENTED(대여 중), Returned = RETURNED(반납).
 */
export const badgeStatus = {
  None: 0,
  Issued: 1,
  Rented: 2,
  Returned: 3,
} as const;

export type BadgeStatus = (typeof badgeStatus)[keyof typeof badgeStatus];
