// 신청 요청·응답 형식(2026-10-13 확정). 신청 사유는 request.reason(TEXT)이라 길이 상한이 없다.
// 신청 목록의 부서 거름(department)은 2026-10-23 사용자 결정: 입력된 부서 값으로 바로 거른다(부서 목록 테이블 없음).
import { badgeStatusCodes } from "@erbdi/shared";
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, IsUUID, Matches } from "class-validator";
import { PAGE_FIELDS, PageQuery } from "../../common/page.query.ts";
import { ADDRESS_PATTERN, ROW_ID_PATTERN } from "../../common/patterns.ts";
import { RequiredText } from "../../common/validation.ts";

/** 신청 상태: 배지가 없으면 REQUESTED(신청), 있으면 배지 상태(수령 전 승인 / 대여 중 / 반납) */
export const REQUEST_STATUSES = ["REQUESTED", ...badgeStatusCodes] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** users.department 길이(VARCHAR(100), DB 테이블 목록 3.1). 가입 입력의 부서 상한과 같다. */
const DEPARTMENT_MAX = 100;

const STATUS_DESCRIPTION =
  "REQUESTED 신청(배지 없음) / ISSUED 수령 전 승인 / RENTED 대여 중 / RETURNED 반납. 배지 사본으로 계산한다.";

@ApiSchema({ name: "RentalRequestCreate" })
export class RentalRequestCreate {
  @ApiProperty({
    description: "대상 장비 식별자(10진수 문자열).",
    pattern: ROW_ID_PATTERN,
    example: "12",
  })
  @IsString({ message: "문자열이어야 한다" })
  @Matches(new RegExp(ROW_ID_PATTERN), { message: "장비 식별자 형식이 아니다" })
  equipmentId!: string;

  @ApiProperty({ description: "신청 사유. 앞뒤 공백을 없앤 뒤 1자 이상.", minLength: 1 })
  @RequiredText()
  reason!: string;
}

/** GET /requests의 쿼리 */
export class RentalRequestListQuery extends PageQuery {
  @ApiPropertyOptional({
    description: `상태로 거른다. 없으면 전체. ${STATUS_DESCRIPTION}`,
    enum: REQUEST_STATUSES,
  })
  @IsOptional()
  @IsIn(REQUEST_STATUSES, { message: `${REQUEST_STATUSES.join("·")} 중 하나여야 한다` })
  status?: RequestStatus;

  @ApiPropertyOptional({
    description:
      "대여자 식별자(users.id, UUID)로 거른다. 관리자만 쓴다(대여자는 무시하고 본인 신청만 본다). 없으면 전체.",
    format: "uuid",
  })
  @IsOptional()
  @IsUUID("all", { message: "UUID 형식이어야 한다" })
  renterId?: string;

  @ApiPropertyOptional({
    description:
      "신청자 부서(users.department)로 거른다. 앞뒤 공백을 없앤 값과 부서가 정확히 같은 신청자의 신청만 준다(부분 일치·대소문자 무시 없음). 관리자만 쓴다(대여자는 무시하고 본인 신청만 본다). 없으면 전체. 앞뒤 공백을 없앤 뒤 빈 값이거나 100자를 넘으면 validation-failed(department)다. 없는 부서는 빈 목록이다. status·renterId·page·size와 함께 쓸 수 있다.",
    minLength: 1,
    maxLength: DEPARTMENT_MAX,
    example: "개발팀",
  })
  @IsOptional()
  @RequiredText(DEPARTMENT_MAX)
  department?: string;
}

@ApiSchema({ name: "RentalRequestEquipment" })
export class RentalRequestEquipment {
  @ApiProperty({ description: "장비 식별자(10진수 문자열).", pattern: ROW_ID_PATTERN })
  id!: string;

  @ApiProperty({ description: "장비명" })
  name!: string;
}

@ApiSchema({ name: "RentalRequestRequester" })
export class RentalRequestRequester {
  @ApiProperty({ description: "이름" })
  name!: string;

  @ApiProperty({ description: "부서" })
  department!: string;

  @ApiProperty({ description: "연락처" })
  contact!: string;

  @ApiProperty({ description: "지갑 주소(소문자).", pattern: ADDRESS_PATTERN })
  address!: string;
}

@ApiSchema({ name: "RentalRequest" })
export class RentalRequestResponse {
  @ApiProperty({
    description: "신청 식별자. 10진수 문자열(온체인에 기록하는 값).",
    pattern: ROW_ID_PATTERN,
    example: "7",
  })
  id!: string;

  @ApiProperty({ description: "대상 장비", type: RentalRequestEquipment })
  equipment!: RentalRequestEquipment;

  @ApiProperty({ description: "신청 사유" })
  reason!: string;

  @ApiProperty({ description: STATUS_DESCRIPTION, enum: REQUEST_STATUSES })
  status!: RequestStatus;

  @ApiProperty({
    description: "신청자. 대여자는 본인 신청만 보므로 본인 정보다.",
    type: RentalRequestRequester,
  })
  requester!: RentalRequestRequester;

  @ApiProperty({ description: "반영 대기 이벤트가 이 신청에 걸려 있으면 true." })
  pending!: boolean;
}

@ApiSchema({ name: "RentalRequestPage" })
export class RentalRequestPageResponse {
  @ApiProperty({ description: "최근 신청이 먼저다.", type: [RentalRequestResponse] })
  items!: RentalRequestResponse[];

  @ApiProperty(PAGE_FIELDS.total)
  total!: number;

  @ApiProperty(PAGE_FIELDS.page)
  page!: number;

  @ApiProperty(PAGE_FIELDS.size)
  size!: number;

  @ApiProperty({
    description:
      "이 응답 전체가 아직 반영 전일 수 있으면 true(초기화 미반영). 값은 DB 사본 그대로 보인다.",
  })
  syncPending!: boolean;
}
