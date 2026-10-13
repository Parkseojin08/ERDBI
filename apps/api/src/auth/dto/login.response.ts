import { ApiProperty } from "@nestjs/swagger";

export class LoginResponse {
  @ApiProperty({
    description: "로그인한 지갑 주소(소문자).",
    pattern: "^0x[0-9a-f]{40}$",
    example: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  })
  address!: string;

  @ApiProperty({
    description:
      "가입을 마친 지갑인지. false면 access 쿠키만 설정되며, POST /api/me로 가입해야 다른 기능을 쓸 수 있다.",
  })
  registered!: boolean;
}
