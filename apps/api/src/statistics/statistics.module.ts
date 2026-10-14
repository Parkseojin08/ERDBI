import { Module } from "@nestjs/common";
import { BadgesModule } from "../badges/badges.module.ts";
import { UsersModule } from "../users/users.module.ts";
import { StatisticsController } from "./statistics.controller.ts";
import { StatisticsService } from "./statistics.service.ts";

/** 통계(관리자). 요청 때 DB 사본을 집계한다. */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule, BadgesModule],
  controllers: [StatisticsController],
  providers: [StatisticsService],
})
export class StatisticsModule {}
