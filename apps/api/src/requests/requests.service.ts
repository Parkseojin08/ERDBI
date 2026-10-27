// 신청 처리(백엔드 API 설계 3·4·5절). 신청은 대상 장비 + 사유다.
// 사람당 같은 장비에 진행 중인 신청은 1건이다(사용자 결정 2026-10-27).
// 조회 범위: 관리자는 전체, 대여자는 본인 신청만. 관리자 여부는 요청마다 컨트랙트로 확인한다.
import {
  type BadgeEventRow,
  type BadgeStatusCode,
  badgeStatusCodeFromContract,
  type LowercaseAddress,
} from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import { isBadgeCopyStale } from "../badges/badge-copy.ts";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { BadgesService } from "../badges/badges.service.ts";
import { type Page, type PageRequest, parseRowId, toPageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { User } from "../users/users.repository.ts";
import type {
  BadgeHistoryItemResponse,
  IssueInputResponse,
  RequestMismatchReason,
} from "./dto/request-detail.dto.ts";
import { type RentalRequest, RequestsRepository } from "./requests.repository.ts";

export interface NewRequestInput {
  /** 대상 장비 식별자(parseRowId를 거친 값) */
  readonly equipmentId: string;
  /** 신청 사유. 앞뒤 공백을 없애고 빈 값을 거부한 값(입력 검증을 거친 값) */
  readonly reason: string;
}

export interface RequestListFilter {
  /** 배지 상태로 거름. null은 배지 없음(신청 상태), 넣지 않으면 전체 */
  readonly badgeStatus?: BadgeStatusCode | null;
  /** 대여자(users.id)로 거름. 관리자만 적용되며 대여자 요청에서는 무시한다 */
  readonly renterId?: string;
  /**
   * 신청자 부서(users.department)와 정확히 같은 신청만. 앞뒤 공백을 없애고 빈 값을 거부한 값(입력 검증을 거친 값).
   * 관리자만 적용되며 대여자 요청에서는 무시한다(renterId와 같은 규칙)
   */
  readonly department?: string;
}

/** 목록의 한 행: 처리 중 표시를 더한다 */
export interface RentalRequestListItem extends RentalRequest {
  readonly pending: boolean;
}

export interface RentalRequestDetail {
  readonly id: string;
  readonly equipmentId: string;
  readonly equipmentName: string;
  readonly reason: string;
  readonly requester: RentalRequest["requester"];
  /** 상태(DB 사본 기준, 목록과 같은 계산). 사본에 배지가 없으면 REQUESTED */
  readonly status: "REQUESTED" | "ISSUED" | "RENTED" | "RETURNED";
  /** 컨트랙트 값과 DB 사본이 다르면 true. 최상위 한 곳에만 둔다 */
  readonly pending: boolean;
  readonly badge: {
    readonly id: string;
    readonly status: "ISSUED" | "RENTED" | "RETURNED";
    readonly mismatch: boolean;
    readonly mismatchReasons: RequestMismatchReason[];
  } | null;
  readonly history: BadgeHistoryItemResponse[];
}

@Injectable()
export class RequestsService {
  private readonly requests: RequestsRepository;
  private readonly badges: BadgesRepository;
  private readonly pending: BadgesService;
  private readonly chain: ChainService;

  constructor(
    requests: RequestsRepository,
    badges: BadgesRepository,
    pending: BadgesService,
    chain: ChainService,
  ) {
    this.requests = requests;
    this.badges = badges;
    this.pending = pending;
    this.chain = chain;
  }

  /**
   * 신청. 만든 직후에는 배지가 없어 상태가 신청이다. 장비가 없으면 null.
   * 판정 순서(사용자 결정 2026-10-23, 원본 2.2 "불일치 때 유효 여부는 컨트랙트 기준"):
   * 1. 장비 없음 → null(호출하는 쪽이 not-found).
   * 2. 사용 중지 → equipment-unavailable(409). 중지는 관리자의 DB 결정이라 컨트랙트를 읽지 않는다.
   * 3. 같은 사용자·장비에 진행 중인 신청(배지 없음·ISSUED·RENTED)이 있음 → request-in-progress(409).
   *    RETURNED면 다시 신청할 수 있다. 사전 검사이고, INSERT 때 잠금 안에서 다시 판정한다(동시 요청).
   * 4. DB 사본이 대여 가능 → 신청을 만든다. 컨트랙트를 읽지 않으므로 노드가 꺼져 있어도 된다.
   * 5. DB 사본이 대여 불가 → 사본이 늦었을 수 있으므로 컨트랙트의 장비별 유효 대여권으로 다시 본다.
   *    없으면(0) 신청을 만들고, 있으면 equipment-unavailable(409)이다.
   *    노드를 읽지 못하면 chain-unavailable(503)이다(컨트랙트로 확인할 수 없다).
   * 대여자는 대여 가능·불가만 보므로 중지와 대여 불가는 같은 코드·문구다(사용자 결정 2026-10-22).
   * 최종 판단은 발급 때 컨트랙트가 한다.
   */
  async create(user: User, input: NewRequestInput): Promise<RentalRequest | null> {
    const suspended = await this.requests.isEquipmentSuspended(input.equipmentId);
    if (suspended === null) {
      return null;
    }
    if (suspended) {
      throw new ProblemException("equipment-unavailable");
    }
    if (await this.requests.hasRequestInProgress(user.id, input.equipmentId)) {
      throw new ProblemException("request-in-progress");
    }
    const available = await this.requests.isEquipmentAvailable(input.equipmentId);
    if (available === null) {
      return null;
    }
    if (
      !available &&
      (await this.chain.activeBadgeIdByEquipment(BigInt(input.equipmentId))) !== 0n
    ) {
      throw new ProblemException("equipment-unavailable");
    }
    const id = await this.requests.create({
      userId: user.id,
      equipmentId: input.equipmentId,
      reason: input.reason,
    });
    return id === null ? null : this.requests.findById(id);
  }

  /**
   * 신청 목록. 관리자는 전체(renterId가 있으면 그 대여자만, department가 있으면 그 부서 신청자만),
   * 대여자면 본인 신청만 본다(renterId·department는 무시한다).
   * 노드를 읽지 못하면 chain-unavailable(503)이다(범위를 정할 수 없다).
   * 행마다 처리 중 표시를 더하고 초기화 미반영이면 전체 처리 중을 둔다.
   */
  async search(
    user: User,
    filter: RequestListFilter,
    page: PageRequest,
  ): Promise<Page<RentalRequestListItem> & { syncPending: boolean }> {
    const window = toPageWindow(page);
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const overview = await this.pending.overview();
    // 대여자는 renterId를 무시하고 본인 신청만 본다. 관리자는 renterId가 있으면 그 사용자의 신청만 본다.
    const userId = isAdmin ? filter.renterId : user.id;
    // 부서 거름도 관리자에게만 적용한다. 대여자는 본인 신청 범위가 이미 정해져 있다.
    const department = isAdmin ? filter.department : undefined;
    const { items, total } = await this.requests.search({
      ...window,
      ...(userId === undefined ? {} : { userId }),
      ...(department === undefined ? {} : { department }),
      ...(filter.badgeStatus === undefined ? {} : { badgeStatus: filter.badgeStatus }),
    });
    return {
      items: items.map((item) => ({
        ...item,
        pending: overview.reset || overview.requestIds.has(item.id),
      })),
      total,
      page: page.page,
      size: page.size,
      syncPending: overview.reset,
    };
  }

  /**
   * 발급 입력값(7.3절). 신청에서 입력값(신청·장비 식별자, 대여자 지갑 주소)을 만들어 준다.
   * 관리자가 본인 신청에도 발급할 수 있다(컨트랙트 발급의 호출자 = 대여자 검사는 없다).
   * 사전 확인 순서: 신청에 배지 있음 → 장비 사용 중지(DB) → 장비에 유효 배지 있음.
   * 컨트랙트는 DB의 사용 중지를 모르므로 중지 확인은 API만 하는 사전 검사다.
   * 최종 판단은 컨트랙트가 한다. 이 검사는 사전 검사다.
   */
  async issueInput(id: string): Promise<IssueInputResponse> {
    const rowId = parseRowId(id);
    if (rowId === null) {
      throw new ProblemException("not-found");
    }
    const request = await this.requests.findById(rowId);
    if (request === null) {
      throw new ProblemException("not-found");
    }
    if ((await this.chain.badgeIdByRequest(BigInt(rowId))) !== 0n) {
      throw new ProblemException("request-already-issued");
    }
    if ((await this.requests.isEquipmentSuspended(request.equipmentId)) === true) {
      throw new ProblemException("equipment-suspended");
    }
    if ((await this.chain.activeBadgeIdByEquipment(BigInt(request.equipmentId))) !== 0n) {
      throw new ProblemException("equipment-badge-active");
    }
    return {
      requestId: request.id,
      equipmentId: request.equipmentId,
      renter: request.requester.walletAddress,
    };
  }

  /**
   * 신청 상세(7.5·7.7절). 관리자·본인만 본다. 남의 신청도 없는 신청과 같은 404다.
   * 없는 신청과 남의 신청이 노드 장애 때도 같은 응답이 되게 isAdmin을 항상 먼저 읽는다.
   * 상태·처리 중은 최상위 한 벌로 둔다(상태는 컨트랙트 기준).
   */
  async getDetail(user: User, id: string): Promise<RentalRequestDetail> {
    const rowId = parseRowId(id);
    if (rowId === null) {
      throw new ProblemException("not-found");
    }
    // 없는 신청과 남의 신청이 노드 장애 때도 같은 응답이 되게 isAdmin을 항상 먼저 읽는다.
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const request = await this.requests.findById(rowId);
    if (request === null || (!isAdmin && request.requester.id !== user.id)) {
      throw new ProblemException("not-found");
    }
    // 신청 상태는 목록과 같이 DB 사본(badge)으로 계산한다(사용자 결정 2026-10-26).
    // 컨트랙트는 처리 중 판정과 배지(badge) 값에만 쓴다.
    const requestCopy = await this.badges.findBadgeByRequestId(rowId);
    const copyStatus = requestCopy?.status ?? "REQUESTED";
    const badgeId = await this.chain.badgeIdByRequest(BigInt(rowId));
    if (badgeId === 0n) {
      // 컨트랙트에 배지 없음. 사본이 있으면 수집기가 아직 지우지 않은 것이므로 처리 중이다.
      return {
        ...toDetailBase(request),
        status: copyStatus,
        pending: requestCopy !== null,
        badge: null,
        history: [],
      };
    }
    const view = await this.chain.badgeOf(badgeId);
    if (view === null) {
      // badgeByRequest가 0이 아닌데 getBadge가 되돌린다. 정상 노드에서는 있을 수 없다.
      throw new ProblemException("internal-error");
    }
    const status = badgeStatusCodeFromContract(view.status);
    if (status === null) {
      throw new ProblemException("internal-error");
    }
    const copy = await this.badges.findBadgeById(badgeId.toString());
    const pending = isBadgeCopyStale(copy, view, status);
    const mismatchReasons = mismatchOf(
      view.equipmentId,
      view.renter,
      request.equipmentId,
      request.requester.walletAddress,
    );
    const events = await this.badges.findEventsByBadgeId(badgeId.toString());
    // 요청자가 관리자가 아니고 배지 대여자가 본인이 아니면 남의 지갑 주소가 나가지 않게 빈 배열이다.
    const history = isAdmin || view.renter === user.walletAddress ? events.map(toHistoryItem) : [];
    return {
      ...toDetailBase(request),
      status: copyStatus,
      pending,
      badge: {
        id: badgeId.toString(),
        status,
        mismatch: mismatchReasons.length > 0,
        mismatchReasons,
      },
      history,
    };
  }
}

/** 상세 응답의 공통 부분(신청 행 그대로). */
function toDetailBase(
  request: RentalRequest,
): Pick<RentalRequestDetail, "id" | "equipmentId" | "equipmentName" | "reason" | "requester"> {
  return {
    id: request.id,
    equipmentId: request.equipmentId,
    equipmentName: request.equipmentName,
    reason: request.reason,
    requester: request.requester,
  };
}

/** 배지 값과 신청 값의 불일치 사유. 없으면 빈 배열이다. */
function mismatchOf(
  badgeEquipmentId: string,
  badgeRenter: LowercaseAddress,
  requestEquipmentId: string,
  requesterAddress: LowercaseAddress,
): RequestMismatchReason[] {
  const reasons: RequestMismatchReason[] = [];
  if (badgeEquipmentId !== requestEquipmentId) {
    reasons.push("equipment");
  }
  if (badgeRenter !== requesterAddress) {
    reasons.push("renter");
  }
  return reasons;
}

function toHistoryItem(event: BadgeEventRow): BadgeHistoryItemResponse {
  return {
    badgeId: event.badgeId,
    type: event.eventType,
    signer: event.signerAddress,
    blockTime: event.blockTime.toISOString(),
    txHash: event.txHash,
  };
}
