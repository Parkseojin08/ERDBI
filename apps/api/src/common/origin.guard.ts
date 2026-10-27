import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { ProblemException } from "./problem/problem.ts";

/** 상태를 바꾸지 않는 메서드. 이 밖의 메서드는 Origin을 확인한다. */
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF 방어(백엔드 API 설계 4.1): 상태를 바꾸는 요청은 Origin 헤더가 웹 주소(WEB_ORIGIN)와
 * 같아야 한다. 쿠키는 요청에 자동으로 실리므로 SameSite=Strict에 더해 확인한다.
 * 브라우저는 POST 등에 Origin을 항상 붙이고, Vite proxy는 Origin을 그대로 전달한다.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly webOrigin: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.webOrigin = config.webOrigin;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method) || request.headers.origin === this.webOrigin) {
      return true;
    }
    throw new ProblemException("origin-not-allowed");
  }
}
