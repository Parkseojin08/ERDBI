// 장비 등록·수정의 multipart 본문을 읽는다(백엔드 API 설계 4절 장비 사진).
// 인터셉터는 가드 뒤에 돌므로 관리자가 아닌 요청의 본문은 읽지 않는다.
// 텍스트 필드는 request.body, 사진(필드 photo, 1개)은 request.file(메모리)에 둔다.
// 크기 상한(PHOTO_MAX_BYTES)을 넘으면 읽는 중에 끊는다.
import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import type { Request, RequestHandler, Response } from "express";
import multer, { MulterError } from "multer";
import type { Observable } from "rxjs";
import { ProblemException } from "../../common/problem/problem.ts";
import { APP_CONFIG, type AppConfig } from "../../config/config.ts";

/** 사진 파일의 multipart 필드 이름 */
export const PHOTO_FIELD = "photo";

/** 텍스트 필드 하나의 크기 상한(바이트). 장비명 100자(UTF-8 최대 400바이트)보다 넉넉하게 둔다 */
const FIELD_MAX_BYTES = 4096;

function toProblem(error: unknown): unknown {
  if (!(error instanceof MulterError)) {
    // busboy가 본문을 해석하지 못했다(경계 없음, 중간에 끊김 등).
    return error instanceof Error && !(error instanceof ProblemException)
      ? new ProblemException("malformed-request")
      : error;
  }
  switch (error.code) {
    case "LIMIT_FILE_SIZE":
      return new ProblemException("photo-too-large");
    case "LIMIT_UNEXPECTED_FILE":
    case "LIMIT_FILE_COUNT":
      return new ProblemException("validation-failed", {
        errors: [
          {
            field: error.field ?? PHOTO_FIELD,
            message: `파일은 ${PHOTO_FIELD} 필드에 하나만 보낼 수 있다`,
          },
        ],
      });
    default:
      return new ProblemException("validation-failed", {
        errors: [{ field: error.field ?? "(form)", message: "필드가 너무 많거나 값이 너무 길다" }],
      });
  }
}

@Injectable()
export class PhotoUploadInterceptor implements NestInterceptor {
  private readonly upload: RequestHandler;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.upload = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: config.photoMaxBytes,
        files: 1,
        fields: 10,
        fieldSize: FIELD_MAX_BYTES,
      },
    }).single(PHOTO_FIELD);
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    if (request.is("multipart/form-data") !== "multipart/form-data") {
      throw new ProblemException("unsupported-media-type");
    }
    await new Promise<void>((resolve, reject) => {
      this.upload(request, http.getResponse<Response>(), (error: unknown) => {
        if (error === undefined || error === null) {
          resolve();
        } else {
          reject(toProblem(error));
        }
      });
    });
    return next.handle();
  }
}
