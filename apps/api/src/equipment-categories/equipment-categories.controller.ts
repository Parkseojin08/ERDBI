// 장비 분류 경로(백엔드 API 설계 5절): 목록은 가입한 사용자, 생성·수정·삭제는 관리자.
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { RequireAdmin, RequireRegistered } from "../auth/guards/require.ts";
import { JsonBody } from "../common/json-body.interceptor.ts";
import { parseRowId } from "../common/pagination.ts";
import { ROW_ID_PATTERN } from "../common/patterns.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { ProblemException } from "../common/problem/problem.ts";
import {
  EquipmentCategoryListResponse,
  EquipmentCategoryRequest,
  EquipmentCategoryResponse,
} from "./dto/equipment-category.dto.ts";
import { EquipmentCategoriesService } from "./equipment-categories.service.ts";
import type { EquipmentCategory } from "./equipment-category.repository.ts";

const ID_PARAM = {
  name: "id",
  description: "분류 식별자(10진수 문자열). 형식이 아니면 not-found다.",
  schema: { type: "string", pattern: ROW_ID_PATTERN },
} as const;

function toResponse(category: EquipmentCategory): EquipmentCategoryResponse {
  return { id: category.id, name: category.name };
}

function toRowId(id: string): string {
  const rowId = parseRowId(id);
  if (rowId === null) {
    throw new ProblemException("not-found");
  }
  return rowId;
}

@ApiTags("equipment-categories")
@Controller("equipment-categories")
export class EquipmentCategoriesController {
  private readonly categories: EquipmentCategoriesService;

  constructor(categories: EquipmentCategoriesService) {
    this.categories = categories;
  }

  @Get()
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 분류 목록",
    description: "장비 등록·수정 화면의 선택 목록으로 쓴다. 분류가 없으면 빈 배열이다.",
  })
  @ApiOkResponse({ type: EquipmentCategoryListResponse })
  @ApiProblems("unauthenticated", "not-registered", "account-withdrawn")
  async list(): Promise<EquipmentCategoryListResponse> {
    const items = await this.categories.list();
    return { items: items.map(toResponse) };
  }

  @Post()
  @RequireAdmin()
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "장비 분류 생성 (관리자)" })
  @ApiBody({ type: EquipmentCategoryRequest })
  @ApiCreatedResponse({ type: EquipmentCategoryResponse })
  @ApiProblems(
    "validation-failed",
    "origin-not-allowed",
    "category-name-taken",
    "not-registered",
    "account-withdrawn",
    "admin-required",
    "chain-unavailable",
  )
  async create(@Body() body: EquipmentCategoryRequest): Promise<EquipmentCategoryResponse> {
    return toResponse(await this.categories.create(body.name));
  }

  @Patch(":id")
  @RequireAdmin()
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "장비 분류 이름 수정 (관리자)" })
  @ApiParam(ID_PARAM)
  @ApiBody({ type: EquipmentCategoryRequest })
  @ApiOkResponse({ type: EquipmentCategoryResponse })
  @ApiProblems(
    "validation-failed",
    "origin-not-allowed",
    "not-found",
    "category-name-taken",
    "not-registered",
    "account-withdrawn",
    "admin-required",
    "chain-unavailable",
  )
  async update(
    @Param("id") id: string,
    @Body() body: EquipmentCategoryRequest,
  ): Promise<EquipmentCategoryResponse> {
    return toResponse(await this.categories.update(toRowId(id), body.name));
  }

  @Delete(":id")
  @RequireAdmin()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 분류 삭제 (관리자)",
    description:
      "장비가 쓰고 있는 분류는 category-in-use(409)로 거부한다. 장비를 먼저 다른 분류나 미분류로 바꾼다.",
  })
  @ApiParam(ID_PARAM)
  @ApiNoContentResponse({ description: "삭제됨. 본문 없음." })
  @ApiProblems(
    "origin-not-allowed",
    "not-found",
    "category-in-use",
    "not-registered",
    "account-withdrawn",
    "admin-required",
    "chain-unavailable",
  )
  async delete(@Param("id") id: string): Promise<void> {
    await this.categories.delete(toRowId(id));
  }
}
