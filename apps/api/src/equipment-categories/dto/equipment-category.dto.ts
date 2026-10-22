// 장비 분류 요청·응답 형식(2026-10-22 결정). 이름 길이는 equipment_category 정의와 같다(DB 테이블 목록 3.8, 길이는 제안 50).
import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { ROW_ID_PATTERN } from "../../common/page.query.ts";
import { RequiredText } from "../../common/validation.ts";

export const CATEGORY_NAME_MAX = 50;

/** 분류 생성·수정 입력. 앞뒤 공백을 없앤 뒤 1~50자다. */
export class EquipmentCategoryRequest {
  @ApiProperty({
    description: "분류 이름. 앞뒤 공백을 없앤 뒤 1~50자. 같은 이름은 둘 수 없다.",
    minLength: 1,
    maxLength: CATEGORY_NAME_MAX,
  })
  @RequiredText(CATEGORY_NAME_MAX)
  name!: string;
}

@ApiSchema({ name: "EquipmentCategory" })
export class EquipmentCategoryResponse {
  @ApiProperty({
    description: "분류 식별자. 10진수 문자열.",
    pattern: ROW_ID_PATTERN,
    example: "1",
  })
  id!: string;

  @ApiProperty({ description: "분류 이름", maxLength: CATEGORY_NAME_MAX })
  name!: string;
}

@ApiSchema({ name: "EquipmentCategoryList" })
export class EquipmentCategoryListResponse {
  @ApiProperty({ description: "분류 목록(등록 순).", type: [EquipmentCategoryResponse] })
  items!: EquipmentCategoryResponse[];
}
