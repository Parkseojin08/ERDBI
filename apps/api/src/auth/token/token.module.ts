import { Module } from "@nestjs/common";
import { LoginGuard } from "../guards/login.guard.ts";
import { TokenService } from "./token.service.ts";

/** 토큰 발급·검증과 로그인 확인. 로그인이 필요한 경로를 가진 모듈이 가져다 쓴다. */
@Module({
  providers: [TokenService, LoginGuard],
  exports: [TokenService, LoginGuard],
})
export class TokenModule {}
