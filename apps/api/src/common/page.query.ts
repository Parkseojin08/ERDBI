import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import type { PageRequest } from "./pagination.ts";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** 목록 나누기 쿼리(백엔드 API 설계 4절): 페이지 번호 + 크기. 목록 경로의 쿼리 DTO가 이어받는다. */
export class PageQuery implements PageRequest {
  @ApiPropertyOptional({ description: "페이지 번호(1부터).", minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "1 이상의 정수여야 한다" })
  @Min(1, { message: "1 이상의 정수여야 한다" })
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
