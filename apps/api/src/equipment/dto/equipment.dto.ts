// 장비 요청·응답 형식(2026-10-13 확정). 길이는 equipment 테이블 정의와 같다(DB 테이블 목록 3.2).
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, Matches } from "class-validator";
import { PAGE_FIELDS, PageQuery } from "../../common/page.query.ts";
import { ROW_ID_PATTERN } from "../../common/patterns.ts";
import { MaxCharacters, RequiredText, trimValue } from "../../common/validation.ts";

const NAME_MAX = 100;
/** 분류 식별자 필드: 빈 값(미분류·분류 해제) 또는 10진수 식별자. 범위 검사는 컨트롤러가 한다. */
const CATEGORY_FIELD_PATTERN = "^[0-9]{0,19}$";
/** 목록 분류 거름에서 미분류(category_id IS NULL)를 뜻하는 값 */
export const UNCATEGORIZED = "none";
/** 목록 분류 거름 값: 분류 식별자(ROW_ID_PATTERN과 같은 형식) 또는 none. 범위 검사는 컨트롤러가 한다. */
const CATEGORY_FILTER_PATTERN = `^(?:${UNCATEGORIZED}|${ROW_ID_PATTERN.slice(1, -1)})$`;
const PHOTO_DESCRIPTION =
  "장비 사진 1장. JPEG·PNG·WebP(파일 앞부분으로 판단한다), 크기는 설정값 PHOTO_MAX_BYTES(기본 5242880바이트) 이하.";

/** POST /equipment의 multipart 필드 */
@ApiSchema({ name: "EquipmentCreateForm" })
export class EquipmentCreateForm {
  @ApiProperty({
    description: "장비명. 앞뒤 공백을 없앤 뒤 1~100자.",
    minLength: 1,
    maxLength: NAME_MAX,
  })
  @RequiredText(NAME_MAX)
  name!: string;

  @ApiPropertyOptional({
    description: "장비 분류 식별자(GET /api/equipment-categories의 id). 없거나 빈 값이면 미분류.",
    pattern: CATEGORY_FIELD_PATTERN,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @Matches(new RegExp(CATEGORY_FIELD_PATTERN), { message: "분류 식별자 형식이 아니다" })
  categoryId?: string;

  // 파일은 본문 필드가 아니라 multipart 파일 부분으로 받는다(request.file). 텍스트 필드로 오면 거부한다.
  @ApiPropertyOptional({
    description: `${PHOTO_DESCRIPTION} 선택.`,
    type: "string",
    format: "binary",
  })
  @IsOptional()
  @IsIn([], { message: "파일로 보내야 한다" })
  photo?: undefined;
}

/** PATCH /equipment/{id}의 multipart 필드. 넣은 값만 바꾼다 */
@ApiSchema({ name: "EquipmentUpdateForm", description: "name·photo 중 하나는 있어야 한다." })
export class EquipmentUpdateForm {
  @ApiPropertyOptional({
    description: "장비명. 앞뒤 공백을 없앤 뒤 1~100자. 넣지 않으면 그대로 둔다.",
    minLength: 1,
    maxLength: NAME_MAX,
  })
  @IsOptional()
  @RequiredText(NAME_MAX)
  name?: string;

  @ApiPropertyOptional({
    description:
      "장비 분류 식별자. 넣으면 그 분류로 바꾸고, 빈 값을 넣으면 미분류로 바꾼다. 넣지 않으면 그대로 둔다.",
    pattern: CATEGORY_FIELD_PATTERN,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @Matches(new RegExp(CATEGORY_FIELD_PATTERN), { message: "분류 식별자 형식이 아니다" })
  categoryId?: string;

  @ApiPropertyOptional({
    description: `${PHOTO_DESCRIPTION} 넣으면 사진을 바꾸고, 넣지 않으면 그대로 둔다. 사진 삭제는 없다.`,
    type: "string",
    format: "binary",
  })
  @IsOptional()
  @IsIn([], { message: "파일로 보내야 한다" })
  photo?: undefined;
}

/** GET /equipment의 쿼리 */
export class EquipmentListQuery extends PageQuery {
  @ApiPropertyOptional({
    description:
      "장비명 검색어. 장비명에 들어 있으면 맞는다(대소문자 구분 없음). 앞뒤 공백은 없앤다. 없거나 비면 전체.",
    maxLength: NAME_MAX,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @IsString({ message: "문자열이어야 한다" })
  @MaxCharacters(NAME_MAX)
  q?: string;

  @ApiPropertyOptional({
    description:
      "분류로 거른다. 분류 식별자(GET /api/equipment-categories의 id, 10진수 문자열)면 그 분류의 장비만, none이면 미분류 장비만 준다. 없으면 전체. 앞뒤 공백은 없앤다. 빈 값·형식이 아닌 값은 validation-failed(categoryId)다. 없는 분류 식별자는 빈 목록이다. q·page·size와 함께 쓸 수 있다.",
    pattern: CATEGORY_FILTER_PATTERN,
    example: "3",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @IsString({ message: "문자열이어야 한다" })
  @Matches(new RegExp(CATEGORY_FILTER_PATTERN), {
    message: `분류 식별자 또는 ${UNCATEGORIZED}여야 한다`,
  })
  categoryId?: string;
}

/**
 * 모든 장비 응답에 공통인 필드. 이름 있는 스키마가 아니다(역할별 스키마가 물려받는다).
 * 사용 중지 여부(suspended)는 관리자 스키마에만 둔다. 대여자는 대여 가능·불가만 본다(사용자 결정 2026-10-22).
 */
export class EquipmentFields {
  @ApiProperty({
    description: "장비 식별자. 10진수 문자열(온체인에 기록하는 값).",
    pattern: ROW_ID_PATTERN,
    example: "12",
  })
  id!: string;

  @ApiProperty({ description: "장비명", maxLength: NAME_MAX })
  name!: string;

  @ApiProperty({ description: "사진이 있는지. true면 GET /api/equipment/{id}/photo로 받는다." })
  hasPhoto!: boolean;

  @ApiProperty({
    description: "장비 분류 식별자(10진수 문자열). 미분류면 null.",
    pattern: ROW_ID_PATTERN,
    nullable: true,
    type: "string",
  })
  categoryId!: string | null;

  @ApiProperty({ description: "장비 분류 이름. 미분류면 null.", nullable: true, type: "string" })
  categoryName!: string | null;
}

/** 관리자 응답에만 있는 사용 중지 여부의 설명 */
export const SUSPENDED_PROPERTY = {
  description:
    "사용 중지면 true(관리자 응답에만 있다). 관리자가 POST /api/equipment/{id}/suspend로 중지하고 /resume으로 재개한다. 사용 중지 장비는 available이 false이고 신청·발급할 수 없다. 대여자 응답에는 이 필드가 없고 available: false만 보인다.",
} as const;

/** 장비 등록·수정·사용 중지·재개(관리자 경로)의 응답 */
@ApiSchema({ name: "Equipment" })
export class EquipmentResponse extends EquipmentFields {
  @ApiProperty(SUSPENDED_PROPERTY)
  suspended!: boolean;
}

const AVAILABLE_PROPERTY = {
  description:
    "대여 가능 여부(DB 사본). 유효 배지(수령 전 승인·대여 중)가 없고 사용 중지가 아니면 true. 최종 유효 여부는 컨트랙트가 기준이다.",
} as const;

/** 장비 목록의 한 행(대여자). 사용 중지 여부 필드는 없다 */
@ApiSchema({ name: "EquipmentListItem" })
export class EquipmentListItemResponse extends EquipmentFields {
  @ApiProperty(AVAILABLE_PROPERTY)
  available!: boolean;

  @ApiProperty({
    description:
      "처리 중. 관리자 응답은 반영 대기 이벤트가 이 장비에 걸려 있으면 true다. 대여자 응답은 그 이벤트가 본인 배지(배지의 대여자 주소가 로그인 주소)에 걸린 것일 때만 true이고, 다른 사람 배지 때문이면 false다. 초기화 미반영(syncPending: true)이면 모든 역할의 모든 행이 true다.",
  })
  pending!: boolean;
}

/** 장비 목록의 한 행(관리자): 사용 중지 여부를 더한다 */
@ApiSchema({ name: "EquipmentAdminListItem" })
export class EquipmentAdminListItemResponse extends EquipmentListItemResponse {
  @ApiProperty(SUSPENDED_PROPERTY)
  suspended!: boolean;
}

/** 장비 목록의 쪽 정보(이름 있는 스키마가 아니다. 역할별 목록 스키마가 물려받는다) */
export class EquipmentPageFields {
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

/** 장비 목록(대여자). 행에 사용 중지 여부 필드가 없다 */
@ApiSchema({ name: "EquipmentPage" })
export class EquipmentPageResponse extends EquipmentPageFields {
  @ApiProperty({ description: "최근 등록한 장비가 먼저다.", type: [EquipmentListItemResponse] })
  items!: EquipmentListItemResponse[];
}

/** 장비 목록(관리자). 행에 사용 중지 여부가 있다 */
@ApiSchema({ name: "EquipmentAdminPage" })
export class EquipmentAdminPageResponse extends EquipmentPageFields {
  @ApiProperty({
    description: "최근 등록한 장비가 먼저다. 사용 중지 장비도 들어 있다(suspended: true).",
    type: [EquipmentAdminListItemResponse],
  })
  items!: EquipmentAdminListItemResponse[];
}
