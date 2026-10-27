import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PhotoStorageError } from "../../infra/r2/photo/photo.key.ts";
import {
  buildProblem,
  PROBLEM_CONTENT_TYPE,
  type ProblemBody,
  ProblemException,
  problemCodeForStatus,
} from "./problem.ts";

/** 모든 예외를 RFC 9457 problem details 응답으로 바꾼다. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    // 쿼리 문자열은 빼고 경로만 넣는다. path는 전역 접두사가 빠질 수 있어 originalUrl을 쓴다.
    const instance = request.originalUrl.split("?", 1)[0] ?? request.originalUrl;
    const problem = this.toProblem(exception, instance);
    response.status(problem.status).set("Content-Type", PROBLEM_CONTENT_TYPE).json(problem);
  }

  private toProblem(exception: unknown, instance: string): ProblemBody {
    if (exception instanceof ProblemException) {
      return buildProblem(exception.code, instance, {
        detail: exception.detail,
        errors: exception.errors,
      });
    }
    if (exception instanceof HttpException) {
      const code = problemCodeForStatus(exception.getStatus());
      if (code !== "internal-error") {
        return buildProblem(code, instance);
      }
    }
    const clientStatus = clientErrorStatusOf(exception);
    if (clientStatus !== null) {
      // 요청 쪽 오류라 ERROR 로그를 남기지 않는다. 메시지(한도 값 등)는 응답에 넣지 않는다.
      return buildProblem(problemCodeForStatus(clientStatus), instance);
    }
    if (exception instanceof PhotoStorageError) {
      // R2 요청 실패. 원인은 응답에 넣지 않고 로그에만 남긴다.
      this.logger.error(exception.message);
      return buildProblem("storage-unavailable", instance);
    }
    // 내부 오류의 내용은 응답에 넣지 않고 로그에만 남긴다.
    this.logger.error(
      exception instanceof Error ? (exception.stack ?? exception.message) : exception,
    );
    return buildProblem("internal-error", instance);
  }
}

/**
 * http-errors 형태의 클라이언트 오류(4xx)의 상태 코드. 아니면 null.
 * Express 본문 해석기(body-parser)는 과대 본문(413), 지원하지 않는 문자 집합·압축 방식(415),
 * 풀 수 없는 압축(400) 같은 오류를 http-errors로 만들어 넘긴다. Nest는 깨진 JSON(SyntaxError)만
 * HttpException으로 바꾸고 나머지는 그대로 넘기므로 여기서 상태 코드를 읽는다.
 * http-errors는 4xx에 expose: true를 붙인다. expose가 없는 오류(노드 HTTP 오류 등)는 서버 쪽 실패로 본다.
 */
function clientErrorStatusOf(exception: unknown): number | null {
  if (!(exception instanceof Error)) {
    return null;
  }
  const { status, statusCode, expose } = exception as Error & {
    readonly status?: unknown;
    readonly statusCode?: unknown;
    readonly expose?: unknown;
  };
  const value = status ?? statusCode;
  if (expose !== true || typeof value !== "number" || !Number.isInteger(value)) {
    return null;
  }
  return value >= 400 && value < 500 ? value : null;
}
