import { ApiProperty } from "@nestjs/swagger";

export class UserProfile {
  @ApiProperty({ description: "사용자 식별자(UUID v7)", format: "uuid" })
  id!: string;

  @ApiProperty({ description: "이름", maxLength: 50 })
  name!: string;

  @ApiProperty({ description: "부서", maxLength: 100 })
  department!: string;

  @ApiProperty({ description: "연락처", maxLength: 100 })
  contact!: string;
}

export class MeResponse {
  @ApiProperty({
    description: "로그인한 지갑 주소(소문자).",
    pattern: "^0x[0-9a-f]{40}$",
    example: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  })
  address!: string;

  @ApiProperty({ description: "가입을 마쳤는지. false면 user는 null이고 가입 화면을 보인다." })
  registered!: boolean;

  @ApiProperty({
    description:
      "관리자 여부. 요청할 때마다 컨트랙트(isAdmin)에서 읽는다. 관리자 메뉴 표시에만 쓰고, 권한 검사는 API가 요청마다 한다.",
  })
  isAdmin!: boolean;

  @ApiProperty({
    description: "가입 정보. 가입 전이면 null.",
    type: UserProfile,
    nullable: true,
  })
  user!: UserProfile | null;
}
