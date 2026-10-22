import { ApiProperty } from "@nestjs/swagger";
import { RequiredText } from "../../common/validation.ts";

/**
 * 가입 정보 수정 입력(PATCH /me). 이름·부서·연락처를 함께 보낸다. 길이는 users 테이블 정의와 같다
 * (DB 테이블 목록 3.1). 앞뒤 공백은 없애고 저장한다. 지갑 주소는 바꾸지 않는다.
 */
export class ProfileRequest {
  @ApiProperty({ description: "이름. 앞뒤 공백을 없앤 뒤 1~50자.", minLength: 1, maxLength: 50 })
  @RequiredText(50)
  name!: string;

  @ApiProperty({ description: "부서. 앞뒤 공백을 없앤 뒤 1~100자.", minLength: 1, maxLength: 100 })
  @RequiredText(100)
  department!: string;

  @ApiProperty({
    description: "연락처. 앞뒤 공백을 없앤 뒤 1~100자.",
    minLength: 1,
    maxLength: 100,
  })
  @RequiredText(100)
  contact!: string;
}
