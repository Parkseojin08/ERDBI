// 경로의 권한 표시(백엔드 API 설계 5절의 권한 열). 메서드에 붙인다.
// 이 데코레이터를 쓰는 모듈은 UsersModule을 가져와야 한다(가드가 쓰는 TokenService·UsersRepository).
import { applyDecorators, UseGuards } from "@nestjs/common";
import { ApiCookieAuth } from "@nestjs/swagger";
import { ApiProblems } from "../../common/problem/problem.response.ts";
import { ACCESS_COOKIE } from "../auth.cookies.ts";
import { AdminGuard } from "./admin.guard.ts";
import { LoginGuard } from "./login.guard.ts";
import { RegisteredGuard } from "./registered.guard.ts";

/** 권한 "로그인": access 쿠키가 유효하면 된다. 가입 전에도 통과한다. */
export function RequireLogin(): MethodDecorator {
  return applyDecorators(
    UseGuards(LoginGuard),
    ApiCookieAuth(ACCESS_COOKIE),
    ApiProblems("unauthenticated"),
  );
}

/** 권한 "가입": 로그인 + 가입을 마친 사용자. 탈퇴 계정이면 account-withdrawn(403)이다. */
export function RequireRegistered(): MethodDecorator {
  return applyDecorators(
    UseGuards(LoginGuard, RegisteredGuard),
    ApiCookieAuth(ACCESS_COOKIE),
    ApiProblems("unauthenticated", "not-registered", "account-withdrawn"),
  );
}

/** 권한 "관리자": 로그인 + 가입 + 컨트랙트의 관리자(요청마다 조회). */
export function RequireAdmin(): MethodDecorator {
  return applyDecorators(
    UseGuards(LoginGuard, RegisteredGuard, AdminGuard),
    ApiCookieAuth(ACCESS_COOKIE),
    ApiProblems(
      "unauthenticated",
      "not-registered",
      "account-withdrawn",
      "admin-required",
      "chain-unavailable",
    ),
  );
}
