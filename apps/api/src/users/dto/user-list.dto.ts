// 사용자 목록 요청·응답 형식(2026-10-22 사용자 결정). 관리자 신청 화면의 대상자 select용.
// 연락처는 넣지 않는다. 경로·응답 세부는 제안(백엔드 API 설계 5절).
import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { PAGE_FIELDS, PageQuery } from "../../common/page.query.ts";

/** GET /users의 쿼리: 페이지 번호 + 크기(기존 목록 규칙) */
export class UserListQuery extends PageQuery {}

@ApiSchema({ name: "UserSummary" })
export class UserSummaryResponse {
  @ApiProperty({
    description: "사용자 식별자(UUID v7). 신청 목록의 renterId로 쓴다.",
    format: "uuid",
  })
  id!: string;

  @ApiProperty({ description: "이름" })
  name!: string;

  @ApiProperty({ description: "부서" })
  department!: string;
}

@ApiSchema({ name: "UserPage" })
export class UserPageResponse {
  @ApiProperty({
    description: "이름 오름차순, 같은 이름이면 id 오름차순. 탈퇴 계정은 뺀다.",
    type: [UserSummaryResponse],
  })
  items!: UserSummaryResponse[];

  @ApiProperty(PAGE_FIELDS.total)
  total!: number;

  @ApiProperty(PAGE_FIELDS.page)
  page!: number;

  @ApiProperty(PAGE_FIELDS.size)
  size!: number;
}
