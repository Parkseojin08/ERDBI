// 6단계 신청 상세·발급 입력의 요청·응답 형식(2026-10-14 확정).
// 상태·처리 중은 최상위 한 벌로 둔다. 상태는 컨트랙트 기준, pending은 최상위 한 곳에만 둔다.
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import {
  ADDRESS_PATTERN,
  BADGE_ID_PATTERN,
  HASH_PATTERN,
  ROW_ID_PATTERN,
} from "../../common/patterns.ts";
import {
  REQUEST_STATUSES,
  RentalRequestEquipment,
  RentalRequestRequester,
  type RequestStatus,
} from "./requests.dto.ts";

/** 신청 상세의 불일치 사유. missing-request는 장비 상세의 holder에만 둔다 */
export const REQUEST_MISMATCH_REASONS = ["equipment", "renter"] as const;
export type RequestMismatchReason = (typeof REQUEST_MISMATCH_REASONS)[number];

@ApiSchema({ name: "IssueInput" })
export class IssueInputResponse {
  @ApiProperty({ description: "신청 식별자(10진수 문자열).", pattern: ROW_ID_PATTERN })
  requestId!: string;

  @ApiProperty({ description: "장비 식별자(10진수 문자열).", pattern: ROW_ID_PATTERN })
  equipmentId!: string;

  @ApiProperty({
    description:
      "대여자 지갑 주소(소문자). 신청자의 users.wallet_address다. 그대로 issueBadge에 넣는다.",
    pattern: ADDRESS_PATTERN,
  })
  renter!: string;
}

@ApiSchema({ name: "BadgeState" })
export class BadgeStateResponse {
  @ApiProperty({ description: "배지 식별자(uint256). 10진수 문자열.", pattern: BADGE_ID_PATTERN })
  id!: string;

  @ApiProperty({ description: "배지 상태(컨트랙트 값).", enum: ["ISSUED", "RENTED", "RETURNED"] })
  status!: Exclude<RequestStatus, "REQUESTED">;

  @ApiProperty({ description: "배지 값이 신청과 다르면 true." })
  mismatch!: boolean;

  @ApiProperty({
    description: "불일치 사유 여러 개. mismatch가 false면 빈 배열이다.",
    enum: REQUEST_MISMATCH_REASONS,
    isArray: true,
  })
  mismatchReasons!: RequestMismatchReason[];
}

const HISTORY_TYPE_DESCRIPTION =
  "전환 종류(이벤트 종류 코드). 화면 표기는 발급·수령 확인·반납 확인이다.";

@ApiSchema({ name: "BadgeHistoryItem" })
export class BadgeHistoryItemResponse {
  @ApiProperty({ description: "배지 식별자(uint256). 10진수 문자열.", pattern: BADGE_ID_PATTERN })
  badgeId!: string;

  @ApiProperty({ description: HISTORY_TYPE_DESCRIPTION, enum: ["ISSUED", "RECEIVED", "RETURNED"] })
  type!: "ISSUED" | "RECEIVED" | "RETURNED";

  @ApiProperty({ description: "서명자 지갑 주소(소문자).", pattern: ADDRESS_PATTERN })
  signer!: string;

  @ApiProperty({ description: "블록 시각.", type: "string", format: "date-time" })
  blockTime!: string;

  @ApiProperty({ description: "트랜잭션 해시(소문자).", pattern: HASH_PATTERN })
  txHash!: string;
}

@ApiSchema({ name: "RentalRequestDetail" })
export class RentalRequestDetailResponse {
  @ApiProperty({
    description: "신청 식별자. 10진수 문자열(온체인에 기록하는 값).",
    pattern: ROW_ID_PATTERN,
  })
  id!: string;

  @ApiProperty({ description: "대상 장비", type: RentalRequestEquipment })
  equipment!: RentalRequestEquipment;

  @ApiProperty({ description: "신청 사유" })
  reason!: string;

  @ApiProperty({
    description: "신청자. 대여자는 본인 신청만 보므로 본인 정보다.",
    type: RentalRequestRequester,
  })
  requester!: RentalRequestRequester;

  @ApiProperty({
    description:
      "상태(DB 사본 기준, 신청 목록과 같은 계산). 사본에 배지가 없으면 REQUESTED. 컨트랙트 값과 다르면 pending이 true이고, 컨트랙트 값은 badge.status에 있다.",
    enum: REQUEST_STATUSES,
  })
  status!: RequestStatus;

  @ApiProperty({
    description: "컨트랙트 값과 DB 사본이 다르면 true. 최상위 한 곳에만 둔다.",
  })
  pending!: boolean;

  @ApiPropertyOptional({
    description:
      "배지(컨트랙트 값). 배지가 없으면 null(= 신청 상태). null이어도 pending은 true일 수 있다.",
    type: BadgeStateResponse,
    nullable: true,
  })
  badge?: BadgeStateResponse | null;

  @ApiProperty({
    description:
      "그 신청의 배지 이력. 블록·로그 순서대로. 반영 대기 중인 전환은 아직 없다. 요청자가 관리자가 아니고 배지 대여자가 본인이 아니면 빈 배열이다.",
    type: [BadgeHistoryItemResponse],
  })
  history!: BadgeHistoryItemResponse[];
}
