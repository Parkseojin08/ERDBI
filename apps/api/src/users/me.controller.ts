import type { LowercaseAddress } from "@erbdi/shared";
import { Body, Controller, Get, Header, Post, Res, UseGuards } from "@nestjs/common";
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { ACCESS_COOKIE, setRefreshCookie } from "../auth/auth.cookies.ts";
import { LoginGuard, WalletAddress } from "../auth/guards/login.guard.ts";
import { ApiProblems } from "../common/problem.response.ts";
import { MeResponse } from "./dto/me.response.ts";
import { SignupRequest } from "./dto/signup.request.ts";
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

  @Post()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "가입 (이름·부서·연락처)",
    description:
      "로그인한 지갑으로 가입한다. 지갑 주소는 access 쿠키에서 읽고 소문자로 저장한다. 가입과 함께 refresh 쿠키를 설정한다. 가입 정보는 수정할 수 없다.",
  })
  @ApiCreatedResponse({
    type: MeResponse,
    headers: {
      "Set-Cookie": {
        description: "erbdi_refresh. 속성은 이 명세의 설명 '쿠키' 참조.",
        schema: { type: "string" },
      },
    },
  })
  @ApiProblems(
    "validation-failed",
    "unauthenticated",
    "origin-not-allowed",
    "already-registered",
    "chain-unavailable",
  )
  async signup(
    @WalletAddress() address: LowercaseAddress,
    @Body() body: SignupRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MeResponse> {
    const { me, refresh } = await this.users.signup(address, body);
    setRefreshCookie(response, refresh);
    return me;
  }
}
