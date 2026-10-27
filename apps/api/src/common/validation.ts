// 입력 검증(백엔드 API 설계 4절): 요청 단계에서 검증한다. 필수 문자열은 앞뒤 공백을 없앤 뒤
// 빈 값을 거부하고, 길이는 DB 정의(VARCHAR(n), 글자 수)와 같게 한다.
// class-validator의 IsNotEmpty는 공백만 있는 값을 통과시키므로 먼저 공백을 없앤다.
import { applyDecorators, ValidationPipe } from "@nestjs/common";
import { Transform } from "class-transformer";
import { IsNotEmpty, IsString, ValidateBy, type ValidationError } from "class-validator";
import { ProblemException, type ProblemFieldError } from "./problem/problem.ts";

/** 문자열이면 앞뒤 공백을 없앤다. 문자열이 아니면 그대로 두어 형식 검사에서 걸리게 한다. */
export function trimValue(value: unknown): unknown {
  return typeof value === "string" ? value.trim() : value;
}

/** PostgreSQL VARCHAR(n)과 같은 기준(코드 포인트 수)으로 센 글자 수 */
export function countCharacters(value: string): number {
  return Array.from(value).length;
}

/** 글자 수 상한(DB 컬럼 길이와 같은 기준). 문자열이 아니면 거부한다. */
export function MaxCharacters(max: number): PropertyDecorator {
  return ValidateBy({
    name: "maxCharacters",
    constraints: [max],
    validator: {
      validate: (value: unknown) => typeof value === "string" && countCharacters(value) <= max,
      defaultMessage: () => `${max}자 이하여야 한다`,
    },
  });
}

function NoNullCharacter(): PropertyDecorator {
  return ValidateBy({
    name: "noNullCharacter",
    validator: {
      // PostgreSQL 문자열은 U+0000을 담지 못한다.
      validate: (value: unknown) => typeof value === "string" && !value.includes("\u0000"),
      defaultMessage: () => "쓸 수 없는 문자가 있다",
    },
  });
}

/**
 * 필수 문자열 필드. 앞뒤 공백을 없앤 값으로 바꾼 뒤 빈 값과 길이 초과를 거부한다.
 * @param maxLength DB 컬럼 길이(글자 수). TEXT처럼 상한이 없으면 생략한다.
 */
export function RequiredText(maxLength?: number): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) => trimValue(value)),
    IsString({ message: "문자열이어야 한다" }),
    IsNotEmpty({ message: "빈 값은 쓸 수 없다" }),
    NoNullCharacter(),
    ...(maxLength === undefined ? [] : [MaxCharacters(maxLength)]),
  );
}

function toFieldErrors(errors: readonly ValidationError[], parent = ""): ProblemFieldError[] {
  return errors.flatMap((error) => {
    const field = parent === "" ? error.property : `${parent}.${error.property}`;
    const own = Object.values(error.constraints ?? {}).map((message) => ({ field, message }));
    return [...own, ...toFieldErrors(error.children ?? [], field)];
  });
}

/** 요청 본문을 DTO로 바꾸고 검증한다. 정의하지 않은 필드가 있으면 거부한다. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    stopAtFirstError: true,
    exceptionFactory: (errors) =>
      new ProblemException("validation-failed", { errors: toFieldErrors(errors) }),
  });
}
