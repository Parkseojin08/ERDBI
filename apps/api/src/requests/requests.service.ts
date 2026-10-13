// 신청 처리(백엔드 API 설계 3·4·5절). 신청은 대상 장비 + 사유이고 같은 장비 신청 제한은 없다.
// 조회 범위: 관리자는 전체, 대여자는 본인 신청만. 관리자 여부는 요청마다 컨트랙트로 확인한다.
import { Injectable } from "@nestjs/common";
import { type Page, type PageRequest, toPageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { User } from "../users/users.repository.ts";
import {
  type BadgeStatusCode,
  type RentalRequest,
  RequestsRepository,
} from "./requests.repository.ts";

export interface NewRequestInput {
  /** 대상 장비 식별자(parseRowId를 거친 값) */
  readonly equipmentId: string;
  /** 신청 사유. 앞뒤 공백을 없애고 빈 값을 거부한 값(입력 검증을 거친 값) */
  readonly reason: string;
}

export interface RequestListFilter {
  /** 배지 상태로 거름. null은 배지 없음(신청 상태), 넣지 않으면 전체 */
  readonly badgeStatus?: BadgeStatusCode | null;
}

@Injectable()
export class RequestsService {
  private readonly requests: RequestsRepository;
  private readonly chain: ChainService;

  constructor(requests: RequestsRepository, chain: ChainService) {
    this.requests = requests;
    this.chain = chain;
  }

  /**
   * 신청. 만든 직후에는 배지가 없어 상태가 신청이다. 장비가 없으면 null.
   * 대여 불가 장비(유효 배지 사본이 있음)면 equipment-unavailable(409)로 거부한다.
   * 이 검사는 DB 사본 기준의 사전 검사이고, 최종 판단은 발급 때 컨트랙트가 한다.
   */
  async create(user: User, input: NewRequestInput): Promise<RentalRequest | null> {
    const available = await this.requests.isEquipmentAvailable(input.equipmentId);
    if (available === null) {
      return null;
    }
    if (!available) {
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
   * 신청 목록. 관리자는 전체, 대여자는 본인 신청만 본다.
   * 노드를 읽지 못하면 chain-unavailable(503)이다(범위를 정할 수 없다).
   */
  async search(
    user: User,
    filter: RequestListFilter,
    page: PageRequest,
  ): Promise<Page<RentalRequest>> {
    const window = toPageWindow(page);
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const { items, total } = await this.requests.search({
      ...window,
      ...(isAdmin ? {} : { userId: user.id }),
      ...(filter.badgeStatus === undefined ? {} : { badgeStatus: filter.badgeStatus }),
    });
    return { items, total, page: page.page, size: page.size };
  }
}
