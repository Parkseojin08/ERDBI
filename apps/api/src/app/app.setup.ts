import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";

/** 모든 경로의 접두사(백엔드 API 설계 5절, 웹 앱 설계 6절). 쿠키 Path도 이 값을 기준으로 한다. */
export const API_PREFIX = "api";

/** 실행(main.ts)과 테스트가 같은 설정으로 앱을 띄우도록 한곳에 둔다. */
export function configureApp(app: NestExpressApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.disable("x-powered-by");
  // 토큰 쿠키를 읽는다(request.cookies). 서명 쿠키는 쓰지 않는다.
  app.use(cookieParser());
}
