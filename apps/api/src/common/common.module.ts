import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_PIPE } from "@nestjs/core";
import { OriginGuard } from "./origin.guard.ts";
import { ProblemFilter } from "./problem/problem.filter.ts";
import { createValidationPipe } from "./validation.ts";

/** 모든 요청에 적용하는 공통 처리(오류 형식, Origin 확인, 입력 검증). */
@Module({
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
  ],
})
export class CommonModule {}
