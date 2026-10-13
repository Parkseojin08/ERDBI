import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { RequestsRepository } from "./requests.repository.ts";
import { RequestsService } from "./requests.service.ts";

/**
 * 신청(request 테이블). 경로(controller)와 요청·응답 형식(dto)은 4단계 형식 확정 뒤에 붙인다.
 * 신청·목록 경로에는 RequireRegistered를 붙인다(백엔드 API 설계 5절).
 */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule],
  providers: [RequestsRepository, RequestsService],
  exports: [RequestsService],
})
export class RequestsModule {}
