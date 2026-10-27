// 사용자 목록 경로(관리자 전용). 관리자 신청 화면의 대상자 select에 쓴다(2026-10-22 사용자 결정).
import { Controller, Get, Header, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireAdmin } from "../auth/guards/require.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { UserListQuery, UserPageResponse } from "./dto/user-list.dto.ts";
import { UsersService } from "./users.service.ts";

@ApiTags("users")
@Controller("users")
export class UsersAdminController {
  private readonly users: UsersService;

  constructor(users: UsersService) {
    this.users = users;
  }

  @Get()
  @RequireAdmin()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "사용자 목록 (관리자, 대상자 선택용)",
    description:
      "가입한 사용자를 이름 오름차순(같은 이름이면 id 오름차순)으로 준다. 신청 기록 유무와 관계없이 전체 가입 사용자다. 탈퇴 계정(is_user = false)은 뺀다. 연락처는 주지 않는다. 대여자가 부르면 admin-required(403)다.",
  })
  @ApiOkResponse({ type: UserPageResponse })
  @ApiProblems("validation-failed")
  async list(@Query() query: UserListQuery): Promise<UserPageResponse> {
    const page = await this.users.listRegistered(query);
    return {
      items: page.items.map((user) => ({
        id: user.id,
        name: user.name,
        department: user.department,
      })),
      total: page.total,
      page: page.page,
      size: page.size,
    };
  }
}
