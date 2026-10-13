import { Body, Controller, Get, Header, Post, Query } from "@nestjs/common";
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/guards/registered.guard.ts";
import { RequireRegistered } from "../auth/guards/require.ts";
import { parseRowId } from "../common/pagination.ts";
import { ApiProblems } from "../common/problem.response.ts";
import { ProblemException } from "../common/problem.ts";
import type { User } from "../users/users.repository.ts";
import {
  RentalRequestCreate,
  RentalRequestListQuery,
  RentalRequestPageResponse,
  RentalRequestResponse,
} from "./dto/requests.dto.ts";
import type { RentalRequest } from "./requests.repository.ts";
import { RequestsService } from "./requests.service.ts";

function toResponse(request: RentalRequest): RentalRequestResponse {
  return {
    id: request.id,
    equipment: { id: request.equipmentId, name: request.equipmentName },
    reason: request.reason,
    // 배지가 없으면 신청 상태다(DB 설계 3절).
    status: request.badgeStatus ?? "REQUESTED",
    requester: {
      name: request.requester.name,
      department: request.requester.department,
      contact: request.requester.contact,
      address: request.requester.walletAddress,
    },
  };
}

@ApiTags("requests")
@Controller("requests")
export class RequestsController {
  private readonly requests: RequestsService;

  constructor(requests: RequestsService) {
    this.requests = requests;
  }

  @Post()
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "신청 (대상 장비 + 사유)",
    description:
      "신청자는 로그인한 사용자다. 등록한 직후의 상태는 REQUESTED다. 같은 장비를 여러 번 신청할 수 있다. 반려·취소는 없다. 장비가 없으면 not-found, 대여 불가 장비(유효 배지가 있음, DB 사본 기준)면 equipment-unavailable(409)이다. 최종 판단은 발급 때 컨트랙트가 한다.",
  })
  @ApiCreatedResponse({ type: RentalRequestResponse })
  @ApiProblems("validation-failed", "origin-not-allowed", "not-found", "equipment-unavailable")
  async create(
    @CurrentUser() user: User,
    @Body() body: RentalRequestCreate,
  ): Promise<RentalRequestResponse> {
    const equipmentId = parseRowId(body.equipmentId);
    const created =
      equipmentId === null
        ? null
        : await this.requests.create(user, { equipmentId, reason: body.reason });
    if (created === null) {
      throw new ProblemException("not-found");
    }
    return toResponse(created);
  }

  @Get()
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "신청 목록",
    description:
      "관리자는 전체, 대여자는 본인 신청만 본다. 범위를 정하려고 요청마다 컨트랙트에서 관리자 여부를 읽으므로 노드가 내려가 있으면 chain-unavailable이다. 상태는 배지 사본으로 계산한다. 최근 신청이 먼저다.",
  })
  @ApiOkResponse({ type: RentalRequestPageResponse })
  @ApiProblems("validation-failed", "chain-unavailable")
  async list(
    @CurrentUser() user: User,
    @Query() query: RentalRequestListQuery,
  ): Promise<RentalRequestPageResponse> {
    const filter =
      query.status === undefined
        ? {}
        : { badgeStatus: query.status === "REQUESTED" ? null : query.status };
    const page = await this.requests.search(user, filter, { page: query.page, size: query.size });
    return {
      items: page.items.map(toResponse),
      total: page.total,
      page: page.page,
      size: page.size,
    };
  }
}
