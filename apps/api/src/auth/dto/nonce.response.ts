import { ApiProperty } from "@nestjs/swagger";

export class NonceResponse {
  @ApiProperty({
    description:
      "로그인 메시지(EIP-4361)의 Nonce에 넣을 값. 한 번만 쓸 수 있고, 로그인 요청에 쓰면 결과와 관계없이 사라진다.",
    example: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
    pattern: "^[a-zA-Z0-9]{8,}$",
  })
  nonce!: string;

  @ApiProperty({
    description: "nonce 만료 시각(ISO 8601, UTC). 수명은 설정값 NONCE_TTL(기본 5분).",
    type: String,
    format: "date-time",
    example: "2026-10-12T00:05:00.000Z",
  })
  expiresAt!: string;
}
