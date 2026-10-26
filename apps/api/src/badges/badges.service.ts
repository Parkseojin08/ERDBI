// 반영 대기 판단(7.6절): 행마다 컨트랙트를 읽지 않도록 확인 완료 블록 뒤 로그 중
// badge_event에 없는 것으로 판단한다. 초기화 미반영이면 전체를 처리 중으로 본다.
// DB·노드 접근은 여기에 두고 비교 조건은 @erbdi/shared의 detectChainReset을 쓴다.
import { detectChainReset, type LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { type ChainReads, ChainService } from "../infra/chain/chain.service.ts";
import { BadgesRepository } from "./badges.repository.ts";

export interface PendingOverview {
  /** 초기화·되돌림을 수집기가 아직 반영하지 않음. 목록·통계 전체를 처리 중으로 본다 */
  readonly reset: boolean;
  /** 반영 대기 이벤트가 걸린 장비 식별자 */
  readonly equipmentIds: ReadonlySet<string>;
  /** 반영 대기 이벤트가 걸린 신청 식별자 */
  readonly requestIds: ReadonlySet<string>;
  /**
   * 대여자(배지의 대여자 주소, 소문자)별로 반영 대기 이벤트가 걸린 장비 식별자.
   * 대여자 장비 목록은 본인 배지에 걸린 반영 대기만 처리 중으로 보인다(사용자 결정 2026-10-26).
   */
  readonly equipmentIdsByRenter: ReadonlyMap<string, ReadonlySet<string>>;
}

/** BadgesService가 쓰는 읽기 동작. 시험 대역이 이 모양을 구현한다. */
export type BadgeStore = Pick<BadgesRepository, "findBadgeById" | "hasEventLog" | "getSyncState">;

function emptyOverview(reset: boolean): PendingOverview {
  return { reset, equipmentIds: new Set(), requestIds: new Set(), equipmentIdsByRenter: new Map() };
}

/** 대여자 본인 배지에 걸린 반영 대기가 그 장비에 있는지. 초기화 미반영이면 전체가 처리 중이다 */
export function isPendingForRenter(
  overview: PendingOverview,
  renter: LowercaseAddress,
  equipmentId: string,
): boolean {
  return overview.reset || (overview.equipmentIdsByRenter.get(renter)?.has(equipmentId) ?? false);
}

@Injectable()
export class BadgesService {
  private readonly badges: BadgeStore;
  private readonly chain: ChainReads;
  private readonly config: AppConfig;

  constructor(
    @Inject(BadgesRepository) badges: BadgeStore,
    @Inject(ChainService) chain: ChainReads,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.badges = badges;
    this.chain = chain;
    this.config = config;
  }

  /**
   * 반영 대기 현황. 노드 요청: 블록 번호 1번 + 저장 블록 해시 비교 최대 2번 +
   * 로그 조회 1번 + 사본에 없는 배지의 현재 상태 조회(건별).
   * 노드를 읽지 못하면 chain-unavailable(503)이 호출하는 쪽으로 전달된다.
   */
  async overview(): Promise<PendingOverview> {
    const state = await this.badges.getSyncState();
    const latest = await this.chain.blockNumber();
    if (state !== null) {
      const reason = await detectChainReset(
        {
          chainId: state.chainId,
          contractAddress: state.contractAddress,
          checkedBlockNumber: state.checkedBlockNumber,
          checkedBlockHash: state.checkedBlockHash,
          lastAppliedBlockNumber: state.lastAppliedBlockNumber,
          lastAppliedBlockHash: state.lastAppliedBlockHash,
        },
        { chainId: this.config.chainId, contractAddress: this.config.contractAddress },
        (blockNumber) => this.chain.blockHashOf(BigInt(blockNumber)),
      );
      if (reason !== null) {
        return emptyOverview(true);
      }
    }
    // 확인 완료 블록이 없으면(NULL) 0번 블록부터, 최신 블록이면 읽지 않는다.
    const from =
      state?.checkedBlockNumber === null || state?.checkedBlockNumber === undefined
        ? 0n
        : BigInt(state.checkedBlockNumber) + 1n;
    if (from > latest) {
      return emptyOverview(false);
    }
    const logs = await this.chain.badgeLogs(from, latest);
    const equipmentIds = new Set<string>();
    const requestIds = new Set<string>();
    const equipmentIdsByRenter = new Map<string, Set<string>>();
    const add = (requestId: string, equipmentId: string, renter: string): void => {
      requestIds.add(requestId);
      equipmentIds.add(equipmentId);
      const own = equipmentIdsByRenter.get(renter) ?? new Set<string>();
      own.add(equipmentId);
      equipmentIdsByRenter.set(renter, own);
    };
    for (const log of logs) {
      if (log.kind === "ignored" || log.badgeId === null) {
        continue;
      }
      if (await this.badges.hasEventLog(log.txHash, log.logIndex)) {
        continue;
      }
      if (
        log.kind === "issued" &&
        log.requestId !== null &&
        log.equipmentId !== null &&
        log.renter !== null
      ) {
        add(log.requestId, log.equipmentId, log.renter);
        continue;
      }
      // 수령·반납 로그는 배지 식별자만 담으므로 사본에서 장비·신청을 찾고,
      // 없으면 컨트랙트 현재 상태 조회로 찾는다.
      const copy = await this.badges.findBadgeById(log.badgeId);
      if (copy !== null) {
        add(copy.requestId, copy.equipmentId, copy.borrowerAddress);
        continue;
      }
      const view = await this.chain.badgeOf(BigInt(log.badgeId));
      if (view !== null) {
        add(view.requestId, view.equipmentId, view.renter);
      }
    }
    return { reset: false, equipmentIds, requestIds, equipmentIdsByRenter };
  }
}
