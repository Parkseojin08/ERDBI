import type { LowercaseAddress } from "@erbdi/shared";
import { Controller, Get, Header, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ACCESS_COOKIE } from "../auth/auth.cookies.ts";
import { LoginGuard, WalletAddress } from "../auth/guards/login.guard.ts";
import { ApiProblems } from "../common/problem.response.ts";
import { MeResponse } from "./dto/me.response.ts";
import { UsersService } from "./users.service.ts";

@ApiTags("me")
@ApiCookieAuth(ACCESS_COOKIE)
@Controller("me")
@UseGuards(LoginGuard)
export class MeController {
  private readonly users: UsersService;

  constructor(users: UsersService) {
    this.users = users;
  }

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "내 정보, 관리자 여부",
    description:
      "로그인 상태 확인에 쓴다(웹은 토큰을 읽지 못한다). 가입 전에도 200이며 registered가 false다. 관리자 여부는 컨트랙트에서 읽으므로 노드가 내려가 있으면 chain-unavailable이다.",
  })
  @ApiOkResponse({ type: MeResponse })
  @ApiProblems("unauthenticated", "chain-unavailable")
  getMe(@WalletAddress() address: LowercaseAddress): Promise<MeResponse> {
    return this.users.getMe(address);
  }
}
