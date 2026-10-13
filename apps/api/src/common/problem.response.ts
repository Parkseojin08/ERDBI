// OpenAPI 명세에 쓰는 오류 응답 정의. 실제 본문은 problem.ts의 buildProblem이 만든다.
import { applyDecorators } from "@nestjs/common";
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  getSchemaPath,
} from "@nestjs/swagger";
import {
  PROBLEM_CONTENT_TYPE,
  PROBLEM_TYPE_PREFIX,
  PROBLEMS,
  type ProblemCode,
} from "./problem.ts";

export class ProblemFieldErrorResponse {
  @ApiProperty({ description: "요청 본문의 필드 이름", example: "name" })
  field!: string;

  @ApiProperty({ description: "사람이 읽는 설명", example: "빈 값은 쓸 수 없다" })
  message!: string;
}

export class ProblemResponse {
  @ApiProperty({
    description: `오류 종류 URI. ${PROBLEM_TYPE_PREFIX}<code> 형식.`,
    example: `${PROBLEM_TYPE_PREFIX}validation-failed`,
  })
  type!: string;

  @ApiProperty({ description: "오류 종류의 짧은 설명", example: "입력값이 올바르지 않다" })
  title!: string;

  @ApiProperty({ description: "HTTP 상태 코드", example: 400 })
  status!: number;

  @ApiPropertyOptional({ description: "이번 오류의 자세한 설명" })
  detail?: string;

  @ApiProperty({ description: "오류가 난 요청 경로", example: "/api/me" })
  instance!: string;

  @ApiProperty({
    description: "오류 코드. 웹은 이 값으로 분기한다.",
    enum: Object.keys(PROBLEMS),
    example: "validation-failed",
  })
  code!: string;

  @ApiPropertyOptional({
    description: "입력 검증에서 걸린 항목. code가 validation-failed일 때만 있다.",
    type: [ProblemFieldErrorResponse],
  })
  errors?: ProblemFieldErrorResponse[];
}

/** 이 경로가 돌려줄 수 있는 오류 코드를 명세에 적는다. 상태 코드별로 묶는다. */
export function ApiProblems(...codes: ProblemCode[]): MethodDecorator {
  const byStatus = new Map<number, ProblemCode[]>();
  for (const code of codes) {
    const { status } = PROBLEMS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return applyDecorators(
    ApiExtraModels(ProblemResponse),
    ...Array.from(byStatus, ([status, statusCodes]) =>
      ApiResponse({
        status,
        description: statusCodes.map((code) => `\`${code}\`: ${PROBLEMS[code].title}`).join("<br>"),
        content: {
          [PROBLEM_CONTENT_TYPE]: { schema: { $ref: getSchemaPath(ProblemResponse) } },
        },
      }),
    ),
  );
}
