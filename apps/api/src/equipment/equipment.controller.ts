import {
  Body,
  Controller,
  Get,
  Header,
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
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { RequireAdmin, RequireRegistered } from "../auth/guards/require.ts";
import { ROW_ID_PATTERN } from "../common/page.query.ts";
import { parseRowId } from "../common/pagination.ts";
import { ApiProblems } from "../common/problem.response.ts";
import { ProblemException } from "../common/problem.ts";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import {
  EquipmentCreateForm,
  EquipmentListQuery,
  EquipmentPageResponse,
  EquipmentResponse,
  EquipmentUpdateForm,
} from "./dto/equipment.dto.ts";
import type { Equipment } from "./equipment.repository.ts";
import { EquipmentService } from "./equipment.service.ts";
import { inspectPhoto, PHOTO_CONTENT_TYPES, type ValidPhoto } from "./photo.ts";
import { PHOTO_FIELD, PhotoUploadInterceptor } from "./photo-upload.interceptor.ts";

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
  return { id: equipment.id, name: equipment.name, hasPhoto: equipment.photoId !== null };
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
    summary: "장비명 검색 목록, 대여 가능 여부",
    description:
      "대여 가능 여부는 DB 사본으로 계산한다. 대여자에게도 가능·불가만 보인다. 최근 등록한 장비가 먼저다.",
  })
  @ApiOkResponse({ type: EquipmentPageResponse })
  @ApiProblems("validation-failed")
  async list(@Query() query: EquipmentListQuery): Promise<EquipmentPageResponse> {
    const page = await this.equipment.search(query.q, { page: query.page, size: query.size });
    return {
      items: page.items.map((item) => ({
        id: item.id,
        name: item.name,
        hasPhoto: item.photoId !== null,
        available: item.available,
      })),
      total: page.total,
      page: page.page,
      size: page.size,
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
    return toResponse(
      await this.equipment.create({ name: form.name, ...(photo === undefined ? {} : { photo }) }),
    );
  }

  @Get(":id")
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "장비 상세 (기본)",
    description: "장비명과 사진 유무. 현재 상태(컨트랙트)는 6단계에서 더한다.",
  })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({ type: EquipmentResponse })
  @ApiProblems("not-found")
  async get(@Param("id") id: string): Promise<EquipmentResponse> {
    const rowId = parseRowId(id);
    const equipment = rowId === null ? null : await this.equipment.findById(rowId);
    if (equipment === null) {
      throw new ProblemException("not-found");
    }
    return toResponse(equipment);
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
    if (form.name === undefined && photo === undefined) {
      throw new ProblemException("validation-failed", {
        errors: [{ field: "name", message: `name 또는 ${PHOTO_FIELD} 중 하나는 있어야 한다` }],
      });
    }
    const rowId = parseRowId(id);
    const equipment =
      rowId === null
        ? null
        : await this.equipment.update(rowId, {
            ...(form.name === undefined ? {} : { name: form.name }),
            ...(photo === undefined ? {} : { photo }),
          });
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
