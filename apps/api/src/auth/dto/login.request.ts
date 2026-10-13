import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";
import type { Hex } from "viem";

/** 메시지 길이 상한. 정상 메시지는 300자 안팎이다. */
const MESSAGE_MAX_LENGTH = 2000;

export class LoginRequest {
  @ApiProperty({
    description:
      "지갑이 서명한 EIP-4361(SIWE) 메시지 원문. 서명한 문자열과 한 글자도 다르면 안 된다(공백을 다듬지 않는다). 형식은 이 명세의 설명 '로그인 메시지' 참조.",
    maxLength: MESSAGE_MAX_LENGTH,
    example:
      "localhost:5173 wants you to sign in with your Ethereum account:\n0x70997970C51812dc3A010C7d01b50e0d17dc79C8\n\n\nURI: http://localhost:5173\nVersion: 1\nChain ID: 31337\nNonce: a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6\nIssued At: 2026-10-12T00:00:00.000Z",
  })
  @IsString({ message: "문자열이어야 한다" })
  @MinLength(1, { message: "빈 값은 쓸 수 없다" })
  @MaxLength(MESSAGE_MAX_LENGTH, { message: `${MESSAGE_MAX_LENGTH}자 이하여야 한다` })
  message!: string;

  @ApiProperty({
    // Hex(템플릿 리터럴 타입)는 컴파일러마다 메타데이터가 달라 형식을 직접 적는다.
    type: String,
    description: "personal_sign(EIP-191)으로 메시지에 서명한 값. 0x + 16진수 130자(65바이트).",
    pattern: "^0x[0-9a-fA-F]{130}$",
    example: `0x${"ab".repeat(64)}1b`,
  })
  @IsString({ message: "문자열이어야 한다" })
  @Matches(/^0x[0-9a-fA-F]{130}$/, { message: "0x로 시작하는 16진수 130자여야 한다" })
  signature!: Hex;
}
