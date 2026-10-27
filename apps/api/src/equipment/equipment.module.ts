import { Module } from "@nestjs/common";
import { BadgesModule } from "../badges/badges.module.ts";
import { EquipmentCategoriesModule } from "../equipment-categories/equipment-categories.module.ts";
import { RequestsModule } from "../requests/requests.module.ts";
import { UsersModule } from "../users/users.module.ts";
import { EquipmentController } from "./equipment.controller.ts";
import { EquipmentRepository } from "./equipment.repository.ts";
import { EquipmentService } from "./equipment.service.ts";
import { PhotoUploadInterceptor } from "./photo/photo-upload.interceptor.ts";

/**
 * 장비(equipment 테이블, 사진은 R2). 등록·수정은 관리자, 조회는 가입한 사용자다(백엔드 API 설계 5절).
 */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule, BadgesModule, RequestsModule, EquipmentCategoriesModule],
  controllers: [EquipmentController],
  providers: [EquipmentRepository, EquipmentService, PhotoUploadInterceptor],
  exports: [EquipmentService],
})
export class EquipmentModule {}
