import { Module } from "@nestjs/common";
import { BadgesRepository } from "./badges.repository.ts";
import { BadgesService } from "./badges.service.ts";

/** badge·badge_event·sync_state 읽기 전용(API는 이 테이블에 쓰지 않는다). */
@Module({
  providers: [BadgesRepository, BadgesService],
  exports: [BadgesRepository, BadgesService],
})
export class BadgesModule {}
