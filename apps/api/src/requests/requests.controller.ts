import { Body, Controller, Get, Header, Param, Post, Query } from "@nestjs/common";
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../auth/guards/registered.guard.ts";
import { RequireAdmin, RequireRegistered } from "../auth/guards/require.ts";
import { JsonBody } from "../common/json-body.interceptor.ts";
import { parseRowId } from "../common/pagination.ts";
import { ROW_ID_PATTERN } from "../common/patterns.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { ProblemException } from "../common/problem/problem.ts";
import type { User } from "../users/users.repository.ts";
import { IssueInputResponse, RentalRequestDetailResponse } from "./dto/request-detail.dto.ts";
import {
  RentalRequestCreate,
  RentalRequestListQuery,
  RentalRequestPageResponse,
  RentalRequestResponse,
} from "./dto/requests.dto.ts";
import type { RentalRequest } from "./requests.repository.ts";
import type { RentalRequestListItem } from "./requests.service.ts";
import { RequestsService } from "./requests.service.ts";

function toResponse(request: RentalRequestListItem): RentalRequestResponse {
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
    pending: request.pending,
  };
}

function toDetailResponse(detail: {
  readonly id: string;
  readonly equipmentId: string;
  readonly equipmentName: string;
  readonly reason: string;
  readonly requester: RentalRequest["requester"];
  readonly status: RentalRequestDetailResponse["status"];
  readonly pending: boolean;
  readonly badge: RentalRequestDetailResponse["badge"];
  readonly history: RentalRequestDetailResponse["history"];
}): RentalRequestDetailResponse {
  return {
    id: detail.id,
    equipment: { id: detail.equipmentId, name: detail.equipmentName },
    reason: detail.reason,
    status: detail.status,
    requester: {
      name: detail.requester.name,
      department: detail.requester.department,
      contact: detail.requester.contact,
      address: detail.requester.walletAddress,
    },
    pending: detail.pending,
    badge: detail.badge,
    history: detail.history,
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
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "신청 (대상 장비 + 사유)",
    description:
      "신청자는 로그인한 사용자다. 등록한 직후의 상태는 REQUESTED다. 사람당 같은 장비에 진행 중인 신청은 1건이다. 진행 중은 배지가 없는 신청(REQUESTED) 또는 배지 상태 ISSUED·RENTED이고, RETURNED면 다시 신청할 수 있다. 반려·취소는 없어 발급되지 않은 신청이 남아 있으면 같은 장비를 다시 신청할 수 없다. 판정 순서: 장비가 없으면 not-found(404). 관리자가 사용 중지한 장비면 equipment-unavailable(409)이다(컨트랙트를 읽지 않음). 같은 장비에 본인의 진행 중 신청이 있으면 request-in-progress(409)다(DB로 판정, 동시 요청도 하나만 만든다). DB 사본에 유효 대여권이 없으면 신청을 만든다(컨트랙트를 읽지 않으므로 노드가 내려가 있어도 된다). DB 사본에 유효 대여권이 있으면 사본이 늦었을 수 있으므로 컨트랙트의 장비별 유효 대여권으로 다시 확인한다. 컨트랙트에 유효 대여권이 없으면 신청을 만들고, 있으면 equipment-unavailable(409)이다. 이때 노드를 읽지 못하면 chain-unavailable(503)이다. 대여자에게는 불가 사유(사용 중지·대여 중)를 나누지 않는다. 최종 판단은 발급 때 컨트랙트가 한다.",
  })
  @ApiCreatedResponse({ type: RentalRequestResponse })
  @ApiProblems(
    "validation-failed",
    "origin-not-allowed",
    "not-found",
    "equipment-unavailable",
    "request-in-progress",
    "chain-unavailable",
  )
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
    // 만든 직후에는 배지가 없어 처리 중이 아니다.
    return toResponse({ ...created, pending: false });
  }

  @Get()
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "신청 목록",
    description:
      "관리자는 전체, 대여자는 본인 신청만 본다. 관리자가 renterId(대여자 users.id, UUID)를 주면 그 대여자의 신청만 본다. 관리자가 department(부서)를 주면 앞뒤 공백을 없앤 값과 부서가 정확히 같은 신청자의 신청만 본다. 대여자 요청의 renterId·department는 무시한다(형식 검사는 한다). 범위를 정하려고 요청마다 컨트랙트에서 관리자 여부를 읽으므로 노드가 내려가 있으면 chain-unavailable이다. 상태는 배지 사본으로 계산한다. 반영 대기면 그 신청 행에 처리 중을 보이고, 초기화 미반영이면 전체 처리 중을 보인다. 최근 신청이 먼저다.",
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
    const page = await this.requests.search(
      user,
      {
        ...filter,
        ...(query.renterId === undefined ? {} : { renterId: query.renterId }),
        ...(query.department === undefined ? {} : { department: query.department }),
      },
      { page: query.page, size: query.size },
    );
    return {
      items: page.items.map(toResponse),
      total: page.total,
      page: page.page,
      size: page.size,
      syncPending: page.syncPending,
    };
  }

  @Get(":id/issue-input")
  @RequireAdmin()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "발급 입력값 (관리자)",
    description:
      "신청에서 발급 입력값(신청·장비 식별자, 대여자 지갑 주소)을 만들어 준다. 웹은 이 값을 그대로 issueBadge에 넣고 고칠 수 없게 한다. 관리자가 본인 신청에도 발급할 수 있다. 사전 확인 순서: 신청에 배지 있음 → 장비 사용 중지(equipment-suspended) → 장비에 유효 대여권 있음. 최종 판단은 컨트랙트가 한다(사용 중지는 컨트랙트가 모르는 API 사전 검사다).",
  })
  @ApiParam({
    name: "id",
    description: "신청 식별자(10진수 문자열). 형식이 아니면 not-found다.",
    schema: { type: "string", pattern: ROW_ID_PATTERN },
  })
  @ApiOkResponse({ type: IssueInputResponse })
  @ApiProblems(
    "not-found",
    "request-already-issued",
    "equipment-suspended",
    "equipment-badge-active",
  )
  async issueInput(@Param("id") id: string): Promise<IssueInputResponse> {
    return this.requests.issueInput(id);
  }

  @Get(":id")
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "신청 상세",
    description:
      "관리자·본인만 본다. 남의 신청도 없는 신청과 같은 not-found다. 상태·처리 중은 최상위 한 벌로 둔다. 상태는 신청 목록과 같이 DB 사본으로 계산하고, 컨트랙트 값과 다르면 처리 중이다(컨트랙트 값은 badge에 있다). 배지 이력은 badge_event에서 읽는다. 반영 대기 중인 전환은 아직 이력에 없다.",
  })
  @ApiParam({
    name: "id",
    description: "신청 식별자(10진수 문자열). 형식이 아니면 not-found다.",
    schema: { type: "string", pattern: ROW_ID_PATTERN },
  })
  @ApiOkResponse({ type: RentalRequestDetailResponse })
  @ApiProblems("not-found", "chain-unavailable")
  async get(
    @CurrentUser() user: User,
    @Param("id") id: string,
  ): Promise<RentalRequestDetailResponse> {
    return toDetailResponse(await this.requests.getDetail(user, id));
  }
}
