// 통계(7.7절): 장비별 발급 건수·현재 대여 여부, 상태별 신청 건수.
// 통계 테이블은 없다. 요청 때 DB 사본을 집계한다.
import { Injectable } from "@nestjs/common";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { BadgesService } from "../badges/badges.service.ts";
import type { StatisticsResponse } from "../equipment/dto/equipment-detail.dto.ts";

@Injectable()
export class StatisticsService {
  private readonly badges: BadgesRepository;
  private readonly pending: BadgesService;

  constructor(badges: BadgesRepository, pending: BadgesService) {
    this.badges = badges;
    this.pending = pending;
  }

  async overview(): Promise<StatisticsResponse> {
    const overview = await this.pending.overview();
    const [equipment, requests] = await Promise.all([
      this.badges.equipmentStats(),
      this.badges.requestStatusCounts(),
    ]);
    // 목록과 같은 판단(BadgesService.overview): 초기화 미반영 또는 반영 대기 이벤트가 있으면 처리 중
    const syncPending =
      overview.reset || overview.equipmentIds.size > 0 || overview.requestIds.size > 0;
    return { equipment, requests, syncPending };
  }
}
