import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../auth/guards/registered.guard.ts";
import { RequireAdmin, RequireRegistered } from "../auth/guards/require.ts";
import { parseRowId } from "../common/pagination.ts";
import { ROW_ID_PATTERN } from "../common/patterns.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import type { User } from "../users/users.repository.ts";
import {
  EquipmentAdminPageResponse,
  EquipmentCreateForm,
  EquipmentListQuery,
  EquipmentPageResponse,
  EquipmentResponse,
  EquipmentUpdateForm,
  UNCATEGORIZED,
} from "./dto/equipment.dto.ts";
import {
  BadgeHistoryPageResponse,
  BadgeHistoryQuery,
  EquipmentAdminDetailResponse,
  EquipmentDetailResponse,
} from "./dto/equipment-detail.dto.ts";
import type { Equipment } from "./equipment.repository.ts";
import { type EquipmentDetail, EquipmentService } from "./equipment.service.ts";
import { inspectPhoto, PHOTO_CONTENT_TYPES, type ValidPhoto } from "./photo/photo.ts";
import { PHOTO_FIELD, PhotoUploadInterceptor } from "./photo/photo-upload.interceptor.ts";

/** multer가 메모리에 둔 파일에서 쓰는 부분 */
interface UploadedPhoto {
  readonly buffer: Uint8Array;
}

const ID_PARAM = {
  name: "id",
  description: "장비 식별자(10진수 문자열). 형식이 아니면 not-found다.",
  schema: { type: "string", pattern: ROW_ID_PATTERN },
} as const;

function toResponse(equipment: Equipment): EquipmentResponse {
  return {
    id: equipment.id,
    name: equipment.name,
    hasPhoto: equipment.photoId !== null,
    categoryId: equipment.categoryId,
    categoryName: equipment.categoryName,
    suspended: equipment.suspended,
  };
}

/** 분류 식별자(categoryId)를 BIGINT 범위의 식별자로 바꾼다. 아니면 validation-failed(categoryId)다. */
function categoryRowId(value: string, message: string): string {
  const rowId = parseRowId(value);
  if (rowId === null) {
    throw new ProblemException("validation-failed", {
      errors: [{ field: "categoryId", message }],
    });
  }
  return rowId;
}

/**
 * 분류 식별자 필드를 바꾼다. 필드가 없으면 undefined(그대로 둠), 빈 값이면 null(미분류),
 * 식별자면 그 값이다. 형식이 맞지 않으면 validation-failed다.
 */
function parseCategoryField(value: string | undefined): string | null | undefined {
  if (value === undefined || value === "") {
    return value === undefined ? undefined : null;
  }
  return categoryRowId(value, "분류 식별자 형식이 아니다");
}

/**
 * 목록의 분류 거름 쿼리를 바꾼다. 없으면 undefined(전체), none이면 null(미분류), 식별자면 그 값이다.
 * 형식은 DTO가 검사했고, 여기서는 BIGINT 범위를 넘는 식별자를 validation-failed로 거부한다.
 */
function parseCategoryFilter(value: string | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === UNCATEGORIZED) {
    return null;
  }
  return categoryRowId(value, `분류 식별자 또는 ${UNCATEGORIZED}여야 한다`);
}

function toDetailResponse(
  detail: EquipmentDetail,
): EquipmentDetailResponse | EquipmentAdminDetailResponse {
  const base = {
    id: detail.id,
    name: detail.name,
    hasPhoto: detail.photoId !== null,
    categoryId: detail.categoryId,
    categoryName: detail.categoryName,
    available: detail.available,
    pending: detail.pending,
  };
  // 대여자 응답에는 사용 중지 여부·권한자 정보 필드 자체를 두지 않는다.
  if (detail.holder === undefined || detail.suspended === undefined) {
    return base;
  }
  return { ...base, suspended: detail.suspended, holder: detail.holder };
}

@ApiTags("equipment")
@Controller("equipment")
export class EquipmentController {
  private readonly equipment: EquipmentService;
  private readonly photoMaxBytes: number;

  constructor(equipment: EquipmentService, @Inject(APP_CONFIG) config: AppConfig) {
    this.equipment = equipment;
    this.photoMaxBytes = config.photoMaxBytes;
  }

  @Get()
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비명 검색·분류 거름 목록, 대여 가능 여부",
    description:
      "대여 가능 여부는 DB 사본으로 계산한다. 대여자에게는 가능·불가만 보인다(EquipmentPage, 행에 suspended 필드 없음). 관리자에게는 행마다 사용 중지 여부를 더 준다(EquipmentAdminPage). 응답 모양을 정하려고 요청마다 컨트랙트에서 관리자 여부를 읽는다. 사용 중지 장비는 모든 역할의 목록에 남고 available: false(대여 불가)다. 반영 대기면 그 장비 행에 처리 중을 보인다. 대여자에게는 본인 배지에 걸린 반영 대기만 처리 중으로 보인다. 초기화 미반영이면 전체 처리 중을 보인다. 노드를 읽지 못하면 chain-unavailable이다. 최근 등록한 장비가 먼저다. categoryId로 분류(또는 none: 미분류)를 거를 수 있고 모든 역할이 쓴다.",
  })
  @ApiExtraModels(EquipmentPageResponse, EquipmentAdminPageResponse)
  @ApiResponse({
    status: 200,
    description: "관리자면 EquipmentAdminPage, 대여자면 EquipmentPage.",
    content: {
      "application/json": {
        schema: {
          anyOf: [
            { $ref: getSchemaPath(EquipmentPageResponse) },
            { $ref: getSchemaPath(EquipmentAdminPageResponse) },
          ],
        },
      },
    },
  })
  @ApiProblems("validation-failed", "chain-unavailable")
  async list(
    @CurrentUser() user: User,
    @Query() query: EquipmentListQuery,
  ): Promise<EquipmentPageResponse | EquipmentAdminPageResponse> {
    const categoryId = parseCategoryFilter(query.categoryId);
    const page = await this.equipment.search(
      user,
      query.q,
      { page: query.page, size: query.size },
      categoryId,
    );
    return {
      items: page.items.map((item) => {
        const row = {
          id: item.id,
          name: item.name,
          hasPhoto: item.photoId !== null,
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          available: item.available,
          pending: item.pending,
        };
        // 대여자 행에는 사용 중지 여부 필드 자체를 두지 않는다.
        return page.isAdmin ? { ...row, suspended: item.suspended } : row;
      }),
      total: page.total,
      page: page.page,
      size: page.size,
      syncPending: page.syncPending,
    };
  }

  @Post()
  @RequireAdmin()
  @UseInterceptors(PhotoUploadInterceptor)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 등록 (관리자)",
    description:
      "multipart/form-data로 보낸다. 사진은 선택이다. 권한을 먼저 확인하고 본문을 읽는다. 사진은 R2에 저장하고 DB에는 식별자만 둔다.",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: EquipmentCreateForm })
  @ApiCreatedResponse({ type: EquipmentResponse })
  @ApiProblems(
    "validation-failed",
    "origin-not-allowed",
    "photo-too-large",
    "photo-type-unsupported",
    "storage-unavailable",
  )
  async create(
    @Body() form: EquipmentCreateForm,
    @UploadedFile() file: UploadedPhoto | undefined,
  ): Promise<EquipmentResponse> {
    const photo = this.toValidPhoto(file);
    const categoryId = parseCategoryField(form.categoryId);
    return toResponse(
      await this.equipment.create({
        name: form.name,
        ...(photo === undefined ? {} : { photo }),
        ...(categoryId ? { categoryId } : {}),
      }),
    );
  }

  @Get(":id")
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 상세",
    description:
      "값의 원천은 컨트랙트다. 대여자에게는 대여 가능·불가만 보이고 권한자 정보 필드 자체를 두지 않는다. 관리자에게는 권한자 정보(배지 식별자, 대여자, 배지 상태)를 더 준다. 사본과 다르면 컨트랙트 값을 보이며 처리 중이다. 대여자에게는 본인 배지일 때만 처리 중으로 보인다. 사용 중지 장비도 이력 조회를 위해 대여자·관리자 모두 볼 수 있고 available: false다(신청·발급은 막는다). 사용 중지 여부(suspended)는 관리자 상세에만 있다. 이때 holder는 컨트랙트 값 그대로다.",
  })
  @ApiParam(ID_PARAM)
  @ApiExtraModels(EquipmentDetailResponse, EquipmentAdminDetailResponse)
  @ApiResponse({
    status: 200,
    description: "관리자면 EquipmentAdminDetail, 대여자면 EquipmentDetail.",
    content: {
      "application/json": {
        schema: {
          anyOf: [
            { $ref: getSchemaPath(EquipmentDetailResponse) },
            { $ref: getSchemaPath(EquipmentAdminDetailResponse) },
          ],
        },
      },
    },
  })
  @ApiProblems("not-found", "chain-unavailable")
  async get(
    @CurrentUser() user: User,
    @Param("id") id: string,
  ): Promise<EquipmentDetailResponse | EquipmentAdminDetailResponse> {
    const rowId = parseRowId(id);
    if (rowId === null) {
      throw new ProblemException("not-found");
    }
    return toDetailResponse(await this.equipment.getDetail(user, rowId));
  }

  @Get(":id/badges")
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비별 배지 이력",
    description:
      "전환 종류·서명자·블록 시각·트랜잭션 해시를 블록·로그 순서로 보인다. 관리자는 전체, 대여자는 본인 배지만 본다. 배지 단위로 묶지 않는다.",
  })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({ type: BadgeHistoryPageResponse })
  @ApiProblems("validation-failed", "not-found", "chain-unavailable")
  async badges(
    @CurrentUser() user: User,
    @Param("id") id: string,
    @Query() query: BadgeHistoryQuery,
  ): Promise<BadgeHistoryPageResponse> {
    const rowId = parseRowId(id);
    if (rowId === null) {
      throw new ProblemException("not-found");
    }
    const page = await this.equipment.getBadges(user, rowId, {
      page: query.page,
      size: query.size,
    });
    return { items: [...page.items], total: page.total, page: page.page, size: page.size };
  }

  @Patch(":id")
  @RequireAdmin()
  @UseInterceptors(PhotoUploadInterceptor)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 수정 (관리자)",
    description:
      "multipart/form-data로 보낸다. 넣은 값만 바꾼다(name·photo 중 하나는 있어야 한다). 사진 교체는 새 객체 저장 → DB 갱신 → 이전 객체 삭제 순서다.",
  })
  @ApiParam(ID_PARAM)
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: EquipmentUpdateForm })
  @ApiOkResponse({ type: EquipmentResponse })
  @ApiProblems(
    "validation-failed",
    "origin-not-allowed",
    "not-found",
    "photo-too-large",
    "photo-type-unsupported",
    "storage-unavailable",
  )
  async update(
    @Param("id") id: string,
    @Body() form: EquipmentUpdateForm,
    @UploadedFile() file: UploadedPhoto | undefined,
  ): Promise<EquipmentResponse> {
    const photo = this.toValidPhoto(file);
    const categoryId = parseCategoryField(form.categoryId);
    if (form.name === undefined && photo === undefined && categoryId === undefined) {
      throw new ProblemException("validation-failed", {
        errors: [
          {
            field: "name",
            message: `name, categoryId, ${PHOTO_FIELD} 중 하나는 있어야 한다`,
          },
        ],
      });
    }
    const rowId = parseRowId(id);
    const equipment =
      rowId === null
        ? null
        : await this.equipment.update(rowId, {
            ...(form.name === undefined ? {} : { name: form.name }),
            ...(photo === undefined ? {} : { photo }),
            ...(categoryId === undefined ? {} : { categoryId }),
          });
    if (equipment === null) {
      throw new ProblemException("not-found");
    }
    return toResponse(equipment);
  }

  @Post(":id/suspend")
  @RequireAdmin()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 사용 중지 (관리자)",
    description:
      "장비 행·사진은 지우지 않는다. 사용 중지 장비는 목록·상세에서 대여 불가(available: false)로 보이고 신청·발급 입력 조회가 equipment-suspended(409)로 거부된다. 컨트랙트에 유효 대여권(수령 전 승인·대여 중)이 있으면 equipment-badge-active(409)다. 이미 중지된 장비는 그대로 200으로 돌려준다(중지 시각을 바꾸지 않는다). 본문은 없다. 컨트랙트는 DB의 중지 여부를 모르므로 이 검사는 사전 검사다.",
  })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({ type: EquipmentResponse })
  @ApiProblems("origin-not-allowed", "not-found", "equipment-badge-active", "chain-unavailable")
  async suspend(@Param("id") id: string): Promise<EquipmentResponse> {
    const rowId = parseRowId(id);
    const equipment = rowId === null ? null : await this.equipment.suspend(rowId);
    if (equipment === null) {
      throw new ProblemException("not-found");
    }
    return toResponse(equipment);
  }

  @Post(":id/resume")
  @RequireAdmin()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 사용 재개 (관리자)",
    description:
      "사용 중지를 푼다. 유효 대여권이 없으면 다시 대여 가능으로 보이고 신청·발급할 수 있다. 중지되지 않은 장비는 그대로 200으로 돌려준다. 본문은 없다.",
  })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({ type: EquipmentResponse })
  @ApiProblems("origin-not-allowed", "not-found")
  async resume(@Param("id") id: string): Promise<EquipmentResponse> {
    const rowId = parseRowId(id);
    const equipment = rowId === null ? null : await this.equipment.resume(rowId);
    if (equipment === null) {
      throw new ProblemException("not-found");
    }
    return toResponse(equipment);
  }

  @Get(":id/photo")
  @RequireRegistered()
  @ApiOperation({
    summary: "장비 사진",
    description:
      "권한을 확인한 뒤 API가 R2에서 읽어 응답한다. Content-Type은 저장할 때 판단한 형식이다. 장비가 없거나 사진이 없으면 not-found다. 응답에 Cache-Control: no-store가 붙어 교체한 사진이 바로 보인다.",
  })
  @ApiParam(ID_PARAM)
  @ApiProduces(...PHOTO_CONTENT_TYPES)
  @ApiOkResponse({
    description: "사진 바이트",
    schema: { type: "string", format: "binary" },
    headers: { "Cache-Control": { schema: { type: "string", example: "no-store" } } },
  })
  @ApiProblems("not-found", "storage-unavailable")
  async photo(@Param("id") id: string, @Res() response: Response): Promise<void> {
    const rowId = parseRowId(id);
    const photo = rowId === null ? null : await this.equipment.getPhoto(rowId);
    if (photo === null) {
      throw new ProblemException("not-found");
    }
    const contentType = PHOTO_CONTENT_TYPES.find((type) => type === photo.contentType);
    response
      .status(200)
      .set({
        "Content-Type": contentType ?? "application/octet-stream",
        "Content-Length": String(photo.bytes.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .end(Buffer.from(photo.bytes));
  }

  /** 올린 파일을 검사한다. 파일이 없으면 undefined(사진은 선택). */
  private toValidPhoto(file: UploadedPhoto | undefined): ValidPhoto | undefined {
    if (file === undefined) {
      return undefined;
    }
    const inspection = inspectPhoto(file.buffer, this.photoMaxBytes);
    if (inspection.ok) {
      return inspection.photo;
    }
    switch (inspection.reason) {
      case "too-large":
        throw new ProblemException("photo-too-large");
      case "unsupported-type":
        throw new ProblemException("photo-type-unsupported");
      default:
        throw new ProblemException("validation-failed", {
          errors: [{ field: PHOTO_FIELD, message: "빈 파일은 쓸 수 없다" }],
        });
    }
  }
}
