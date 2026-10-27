import { Module } from "@nestjs/common";
import { TokenModule } from "../auth/token/token.module.ts";
import { MeController } from "./me.controller.ts";
import { UserSessionsRepository } from "./user-sessions.repository.ts";
import { UsersRepository } from "./users.repository.ts";
import { UsersService } from "./users.service.ts";
import { UsersAdminController } from "./users-admin.controller.ts";

@Module({
  imports: [TokenModule],
  controllers: [MeController, UsersAdminController],
  providers: [UsersRepository, UserSessionsRepository, UsersService],
  // 권한 데코레이터(auth/guards/require.ts)를 쓰는 모듈이 이 모듈만 가져오면 되게 함께 내보낸다.
  exports: [UsersRepository, UserSessionsRepository, TokenModule],
})
export class UsersModule {}
