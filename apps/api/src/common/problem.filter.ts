import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PhotoStorageError } from "../infra/r2/photo.key.ts";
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
