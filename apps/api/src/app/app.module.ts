import { type DynamicModule, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.ts";
import { BadgesModule } from "../badges/badges.module.ts";
import { CommonModule } from "../common/common.module.ts";
import { createConfigModule } from "../config/config.module.ts";
import type { AppConfig } from "../config/config.ts";
import { EquipmentModule } from "../equipment/equipment.module.ts";
import { EquipmentCategoriesModule } from "../equipment-categories/equipment-categories.module.ts";
import { ChainModule } from "../infra/chain/chain.module.ts";
import { DbModule } from "../infra/db/db.module.ts";
import { R2Module } from "../infra/r2/r2.module.ts";
import { RequestsModule } from "../requests/requests.module.ts";
import { StatisticsModule } from "../statistics/statistics.module.ts";
import { TransactionsModule } from "../transactions/transactions.module.ts";
import { UsersModule } from "../users/users.module.ts";

@Module({})
export class AppModule {}

/** 설정값을 받아 앱 모듈을 만든다. 실행(main.ts)과 테스트가 함께 쓴다. */
export function createAppModule(config: AppConfig): DynamicModule {
  return {
    module: AppModule,
    imports: [
      createConfigModule(config),
      CommonModule,
      DbModule,
      ChainModule,
      R2Module,
      UsersModule,
      AuthModule,
      EquipmentCategoriesModule,
      EquipmentModule,
      RequestsModule,
      BadgesModule,
      TransactionsModule,
      StatisticsModule,
    ],
  };
}
