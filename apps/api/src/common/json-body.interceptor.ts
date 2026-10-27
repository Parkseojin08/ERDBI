// JSON 본문을 받는 경로의 본문 형식 검사(백엔드 API 설계 4.7절: REST/JSON, 415 unsupported-media-type).
// 본문 해석기는 application/json만 읽고 다른 형식(text/plain 등)은 건너뛰어 빈 본문으로 남긴다.
// 이 검사가 없으면 형식이 틀린 본문이 입력값 오류(validation-failed, 400)로 보인다.
// 인터셉터는 가드 뒤, 파이프(입력 검증) 앞에 돈다. 로그인·권한 판정이 먼저다.
import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from "@nestjs/common";
import type { Request } from "express";
import type { Observable } from "rxjs";
import { ProblemException } from "./problem/problem.ts";

const JSON_TYPE = "application/json";

/** 본문이 있는 요청인지. 길이 0인 본문은 없는 것으로 본다(빈 본문은 입력 검증이 판단한다). */
function hasContent(request: Request): boolean {
  if (request.headers["transfer-encoding"] !== undefined) {
    return true;
  }
  return Number(request.headers["content-length"] ?? "0") > 0;
}

@Injectable()
export class JsonBodyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    // 본문이 있으면 Content-Type이 application/json(문자 집합 지정 가능)이어야 한다.
    if (hasContent(request) && request.is(JSON_TYPE) !== JSON_TYPE) {
      throw new ProblemException("unsupported-media-type");
    }
    return next.handle();
  }
}

/** JSON 본문(@Body)을 받는 경로에 붙인다. multipart 경로는 PhotoUploadInterceptor가 형식을 본다. */
export function JsonBody(): MethodDecorator {
  return applyDecorators(UseInterceptors(JsonBodyInterceptor));
}
