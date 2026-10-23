// 연락처 입력 필드(가입 POST /me, 정보 수정 PATCH /me). 사용자 요청 2026-10-23: 하이픈을 넣은 국내 전화번호.
// 정규식은 @erbdi/shared의 CONTACT_PATTERN_SOURCE 하나를 API 검증·OpenAPI pattern·웹이 같이 쓴다.
// DB CHECK(0007_users_contact_format.sql)도 같은 정규식이다.
import { CONTACT_EXAMPLE, CONTACT_PATTERN_SOURCE, isValidContact } from "@erbdi/shared";
import { applyDecorators } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import { ValidateBy } from "class-validator";
import { RequiredText } from "../../common/validation.ts";

/** 연락처 길이 상한(users.contact VARCHAR(100)). */
export const CONTACT_MAX_LENGTH = 100;

/** 형식이 틀렸을 때의 오류 메시지(problem details errors[].message). */
export const CONTACT_FORMAT_MESSAGE = `하이픈을 넣은 전화번호여야 한다(예: ${CONTACT_EXAMPLE})`;

function ContactFormat(): PropertyDecorator {
  return ValidateBy({
    name: "contactFormat",
    validator: {
      validate: (value: unknown) => typeof value === "string" && isValidContact(value),
      defaultMessage: () => CONTACT_FORMAT_MESSAGE,
    },
  });
}

/**
 * 연락처 필드. 앞뒤 공백을 없앤 뒤 빈 값·길이 초과를 먼저 거부하고(기존 필수 규칙), 그다음 형식을 검사한다.
 * 첫 오류에서 멈추므로(createValidationPipe의 stopAtFirstError) 빈 값은 "빈 값은 쓸 수 없다"가 된다.
 */
export function ContactField(): PropertyDecorator {
  return applyDecorators(
    ApiProperty({
      description: `연락처. 앞뒤 공백을 없앤 뒤 하이픈을 넣은 국내 전화번호(예: ${CONTACT_EXAMPLE}, 02-123-4567).`,
      minLength: 1,
      maxLength: CONTACT_MAX_LENGTH,
      pattern: CONTACT_PATTERN_SOURCE,
      example: CONTACT_EXAMPLE,
    }),
    RequiredText(CONTACT_MAX_LENGTH),
    ContactFormat(),
  );
}
