import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { RequestsController } from "./requests.controller.ts";
import { RequestsRepository } from "./requests.repository.ts";
import { RequestsService } from "./requests.service.ts";

/** 신청(request 테이블). 신청·목록은 가입한 사용자다(백엔드 API 설계 5절). */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule],
  controllers: [RequestsController],
  providers: [RequestsRepository, RequestsService],
  exports: [RequestsService],
})
export class RequestsModule {}
