// 6단계 장비 상세·배지 이력·통계의 요청·응답 형식(2026-10-14 확정).
// 대여자 응답에는 권한자 정보 필드 자체를 두지 않는다. 역할별 스키마는 이름 있는 클래스로 둔다.
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { PAGE_FIELDS, PageQuery } from "../../common/page.query.ts";
import { ADDRESS_PATTERN, BADGE_ID_PATTERN, ROW_ID_PATTERN } from "../../common/patterns.ts";
import { BadgeHistoryItemResponse } from "../../requests/dto/request-detail.dto.ts";
import { EquipmentFields, SUSPENDED_PROPERTY } from "./equipment.dto.ts";

/** 관리자 장비 상세의 권한자 정보에 붙는 불일치 사유 */
export const HOLDER_MISMATCH_REASONS = ["equipment", "renter", "missing-request"] as const;
export type HolderMismatchReason = (typeof HOLDER_MISMATCH_REASONS)[number];

/** 장비 상세(대여자). 권한자 정보와 사용 중지 여부 필드가 없다 */
@ApiSchema({ name: "EquipmentDetail" })
export class EquipmentDetailResponse extends EquipmentFields {
  @ApiProperty({
    description: "대여 가능 여부. 컨트랙트에 유효 대여권이 있거나 사용 중지 장비(DB)면 false.",
  })
  available!: boolean;

  @ApiProperty({
    description:
      "처리 중. 컨트랙트 값과 DB 사본이 다르면(사본만 남은 경우 포함) true다. 대여자 응답은 그 배지가 본인 배지(컨트랙트 또는 사본의 대여자 주소가 로그인 주소)일 때만 true이고, 다른 사람 배지면 false다. 관리자 응답은 배지와 관계없이 true다.",
  })
  pending!: boolean;
}

@ApiSchema({ name: "Borrower" })
export class BorrowerResponse {
  @ApiProperty({
    description: "대여자 지갑 주소(소문자). 컨트랙트에서 읽는다.",
    pattern: ADDRESS_PATTERN,
  })
  address!: string;

  @ApiPropertyOptional({
    description: "이름. users 행이 없으면 null이다.",
    type: "string",
    nullable: true,
  })
  name?: string | null;

  @ApiPropertyOptional({
    description: "부서. users 행이 없으면 null이다.",
    type: "string",
    nullable: true,
  })
  department?: string | null;

  @ApiPropertyOptional({
    description: "연락처. users 행이 없으면 null이다.",
    type: "string",
    nullable: true,
  })
  contact?: string | null;
}

@ApiSchema({ name: "Holder" })
export class HolderResponse {
  @ApiProperty({
    description: "유효 대여권의 배지 식별자(uint256). 10진수 문자열.",
    pattern: BADGE_ID_PATTERN,
  })
  badgeId!: string;

  @ApiProperty({
    description: "대여자. 이름·부서·연락처는 users 행에서 찾는다.",
    type: BorrowerResponse,
  })
  borrower!: BorrowerResponse;

  @ApiProperty({ description: "유효 대여권 상태(컨트랙트 값).", enum: ["ISSUED", "RENTED"] })
  badgeStatus!: "ISSUED" | "RENTED";

  @ApiProperty({ description: "배지 값이 신청과 다르거나 신청이 없으면 true." })
  mismatch!: boolean;

  @ApiProperty({
    description: "불일치 사유 여러 개. mismatch가 false면 빈 배열이다.",
    enum: HOLDER_MISMATCH_REASONS,
    isArray: true,
  })
  mismatchReasons!: HolderMismatchReason[];
}

@ApiSchema({ name: "EquipmentAdminDetail" })
export class EquipmentAdminDetailResponse extends EquipmentDetailResponse {
  @ApiProperty(SUSPENDED_PROPERTY)
  suspended!: boolean;

  @ApiPropertyOptional({
    description: "권한자 정보(관리자 응답에만 있다). 유효 대여권이 없으면 null이다.",
    type: HolderResponse,
    nullable: true,
  })
  holder?: HolderResponse | null;
}

@ApiSchema({ name: "BadgeHistoryPage" })
export class BadgeHistoryPageResponse {
  @ApiProperty({ description: "블록·로그 순서다.", type: [BadgeHistoryItemResponse] })
  items!: BadgeHistoryItemResponse[];

  @ApiProperty(PAGE_FIELDS.total)
  total!: number;

  @ApiProperty(PAGE_FIELDS.page)
  page!: number;

  @ApiProperty(PAGE_FIELDS.size)
  size!: number;
}

@ApiSchema({ name: "StatisticEquipment" })
export class StatisticEquipmentResponse {
  @ApiProperty({ description: "장비 식별자. 10진수 문자열.", pattern: ROW_ID_PATTERN })
  equipmentId!: string;

  @ApiProperty({ description: "장비명." })
  equipmentName!: string;

  @ApiProperty({ description: "그 장비의 배지 수." })
  issuedCount!: number;

  @ApiProperty({
    description:
      "대여 중(RENTED)이면 true. 화면 표기는 대여 중으로 하고 대여 가능 여부로 읽히지 않게 한다.",
  })
  rented!: boolean;
}

@ApiSchema({ name: "StatisticRequests" })
export class StatisticRequestsResponse {
  @ApiProperty({ description: "신청 상태 건수." })
  REQUESTED!: number;

  @ApiProperty({ description: "수령 전 승인 상태 건수." })
  ISSUED!: number;

  @ApiProperty({ description: "대여 중 상태 건수." })
  RENTED!: number;

  @ApiProperty({ description: "반납 상태 건수." })
  RETURNED!: number;
}

@ApiSchema({ name: "Statistics" })
export class StatisticsResponse {
  @ApiProperty({
    description: "장비별 발급 건수·현재 대여 여부. 최근 등록한 장비가 먼저다.",
    type: [StatisticEquipmentResponse],
  })
  equipment!: StatisticEquipmentResponse[];

  @ApiProperty({
    description: "상태별 신청 건수. 신청 목록의 계산과 같다.",
    type: StatisticRequestsResponse,
  })
  requests!: StatisticRequestsResponse;

  @ApiProperty({
    description:
      "이 응답의 값이 아직 반영 전일 수 있으면 true(초기화 미반영 또는 반영 대기 이벤트 있음). 값은 DB 사본 그대로 보인다. 행 단위 처리 중 표시가 없으므로 목록의 syncPending(초기화 미반영만)과 달리 반영 대기 이벤트도 포함한다.",
  })
  syncPending!: boolean;
}

/** GET /equipment/{id}/badges의 쿼리 */
export class BadgeHistoryQuery extends PageQuery {}
