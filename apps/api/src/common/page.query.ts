import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import type { PageRequest } from "./pagination.ts";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/**
 * 페이지 번호의 상한. 1e300 같은 값은 정수로 통과해도 OFFSET 계산에서 안전한 정수를 넘어
 * 서버 오류가 나므로 요청 단계에서 거부한다. 상한에서도 OFFSET((page - 1) × size)은
 * 안전한 정수 범위 안이고, 실제 행 수보다 훨씬 커서 닿지 못하는 행이 생기지 않는다.
 */
export const MAX_PAGE = 1_000_000_000;
const PAGE_MESSAGE = `1 이상 ${MAX_PAGE} 이하의 정수여야 한다`;

/** 목록 나누기 쿼리(백엔드 API 설계 4절): 페이지 번호 + 크기. 목록 경로의 쿼리 DTO가 이어받는다. */
export class PageQuery implements PageRequest {
  @ApiPropertyOptional({
    description: "페이지 번호(1부터).",
    minimum: 1,
    maximum: MAX_PAGE,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: PAGE_MESSAGE })
  @Min(1, { message: PAGE_MESSAGE })
  @Max(MAX_PAGE, { message: PAGE_MESSAGE })
  page: number = 1;

  @ApiPropertyOptional({
    description: "한 페이지의 행 수.",
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: `1 이상 ${MAX_PAGE_SIZE} 이하의 정수여야 한다` })
  @Min(1, { message: `1 이상 ${MAX_PAGE_SIZE} 이하의 정수여야 한다` })
  @Max(MAX_PAGE_SIZE, { message: `1 이상 ${MAX_PAGE_SIZE} 이하의 정수여야 한다` })
  size: number = DEFAULT_PAGE_SIZE;
}

/** 목록 응답의 공통 필드 설명 */
export const PAGE_FIELDS = {
  total: { description: "조건에 맞는 전체 행 수" },
  page: { description: "페이지 번호(1부터)" },
  size: { description: "한 페이지의 행 수" },
} as const;

/** 식별자(equipment.id·request.id, BIGINT)의 표기: 10진수 문자열 */
export const ROW_ID_PATTERN = "^[1-9][0-9]{0,18}$";
