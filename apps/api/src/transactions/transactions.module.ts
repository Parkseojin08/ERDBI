import { Module } from "@nestjs/common";
import { BadgesModule } from "../badges/badges.module.ts";
import { UsersModule } from "../users/users.module.ts";
import { TransactionsController } from "./transactions.controller.ts";
import { TransactionsService } from "./transactions.service.ts";

/** 트랜잭션 상태 판정(가입한 사용자). */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule, BadgesModule],
  controllers: [TransactionsController],
  providers: [TransactionsService],
})
export class TransactionsModule {}
