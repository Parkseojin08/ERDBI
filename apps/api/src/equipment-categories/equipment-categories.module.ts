import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { EquipmentCategoriesController } from "./equipment-categories.controller.ts";
import { EquipmentCategoriesService } from "./equipment-categories.service.ts";
import { EquipmentCategoryRepository } from "./equipment-category.repository.ts";

/** 장비 분류(equipment_category 테이블). 생성·수정·삭제는 관리자, 목록은 가입한 사용자다. */
@Module({
  // 권한 데코레이터(auth/guards/require.ts)가 쓰는 모듈
  imports: [UsersModule],
  controllers: [EquipmentCategoriesController],
  providers: [EquipmentCategoryRepository, EquipmentCategoriesService],
  exports: [EquipmentCategoryRepository],
})
export class EquipmentCategoriesModule {}
