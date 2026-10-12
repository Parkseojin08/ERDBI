import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { ProblemFilter } from "./problem.filter.ts";

/** 모든 요청에 적용하는 공통 처리(오류 형식). */
@Module({
  providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
})
export class CommonModule {}
