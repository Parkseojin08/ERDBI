import { Controller, Get, Header } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireAdmin } from "../auth/guards/require.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { StatisticsResponse } from "../equipment/dto/equipment-detail.dto.ts";
import { StatisticsService } from "./statistics.service.ts";

@ApiTags("statistics")
@Controller("statistics")
export class StatisticsController {
  private readonly statistics: StatisticsService;

  constructor(statistics: StatisticsService) {
    this.statistics = statistics;
  }

  @Get()
  @RequireAdmin()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "통계 (관리자)",
    description:
      "장비별 발급 건수·현재 대여 여부, 상태별 신청 건수를 요청 때 DB 집계로 보인다. 신청 상태 계산은 신청 목록과 같다. 반영 대기·초기화 미반영이면 처리 중을 보인다. 값은 DB 사본 그대로다.",
  })
  @ApiOkResponse({ type: StatisticsResponse })
  @ApiProblems()
  async get(): Promise<StatisticsResponse> {
    return this.statistics.overview();
  }
}
