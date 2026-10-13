import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { EquipmentRepository } from "./equipment.repository.ts";
import { EquipmentService } from "./equipment.service.ts";

/**
 * 장비(equipment 테이블, 사진은 R2). 경로(controller)와 요청·응답 형식(dto)은 4단계 형식 확정 뒤에 붙인다.
 * 등록·수정 경로에는 RequireAdmin, 조회 경로에는 RequireRegistered를 붙인다(백엔드 API 설계 5절).
 */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule],
  providers: [EquipmentRepository, EquipmentService],
  exports: [EquipmentService],
})
export class EquipmentModule {}
