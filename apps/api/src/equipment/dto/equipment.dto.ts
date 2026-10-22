// 장비 요청·응답 형식(2026-10-13 확정). 길이는 equipment 테이블 정의와 같다(DB 테이블 목록 3.2).
import { ApiProperty, ApiPropertyOptional, ApiSchema } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, Matches } from "class-validator";
import { PAGE_FIELDS, PageQuery, ROW_ID_PATTERN } from "../../common/page.query.ts";
import { MaxCharacters, RequiredText, trimValue } from "../../common/validation.ts";

const NAME_MAX = 100;
/** 분류 식별자 필드: 빈 값(미분류·분류 해제) 또는 10진수 식별자. 범위 검사는 컨트롤러가 한다. */
const CATEGORY_FIELD_PATTERN = /^(?:[0-9]{1,19})?$/;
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
    pattern: "^[0-9]{0,19}$",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @Matches(CATEGORY_FIELD_PATTERN, { message: "분류 식별자 형식이 아니다" })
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
    pattern: "^[0-9]{0,19}$",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimValue(value))
  @Matches(CATEGORY_FIELD_PATTERN, { message: "분류 식별자 형식이 아니다" })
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
}

@ApiSchema({ name: "Equipment" })
export class EquipmentResponse {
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

  @ApiProperty({
    description:
      "사용 중지면 true(관리자가 POST /api/equipment/{id}/suspend로 중지, /resume으로 재개). 사용 중지 장비는 available이 false이고 신청·발급할 수 없다. 목록·상세·배지 이력은 그대로 볼 수 있다.",
  })
  suspended!: boolean;
}

@ApiSchema({ name: "EquipmentListItem" })
export class EquipmentListItemResponse extends EquipmentResponse {
  @ApiProperty({
    description:
      "대여 가능 여부(DB 사본). 유효 배지(수령 전 승인·대여 중)가 없으면 true. 최종 유효 여부는 컨트랙트가 기준이다.",
  })
  available!: boolean;

  @ApiProperty({ description: "반영 대기 이벤트가 이 장비에 걸려 있으면 true." })
  pending!: boolean;
}

@ApiSchema({ name: "EquipmentPage" })
export class EquipmentPageResponse {
  @ApiProperty({ description: "최근 등록한 장비가 먼저다.", type: [EquipmentListItemResponse] })
  items!: EquipmentListItemResponse[];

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
