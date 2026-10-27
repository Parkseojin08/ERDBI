import type { LowercaseAddress } from "@erbdi/shared";
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Res,
} from "@nestjs/common";
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { clearAccessCookie, clearRefreshCookie, setRefreshCookie } from "../auth/auth.cookies.ts";
import { WalletAddress } from "../auth/guards/login.guard.ts";
import { CurrentUser } from "../auth/guards/registered.guard.ts";
import { RequireLogin, RequireRegistered } from "../auth/guards/require.ts";
import { JsonBody } from "../common/json-body.interceptor.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { MeResponse, UserProfile } from "./dto/me.response.ts";
import { ProfileRequest } from "./dto/profile.request.ts";
import { SignupRequest } from "./dto/signup.request.ts";
import type { User } from "./users.repository.ts";
import { UsersService } from "./users.service.ts";

@ApiTags("me")
@Controller("me")
export class MeController {
  private readonly users: UsersService;

  constructor(users: UsersService) {
    this.users = users;
  }

  @Get()
  @RequireLogin()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "내 정보, 관리자 여부",
    description:
      "로그인 상태 확인에 쓴다(웹은 토큰을 읽지 못한다). 가입 전에도 200이며 registered가 false다. 탈퇴 계정이면 account-withdrawn(403)이다. 관리자 여부는 컨트랙트에서 읽으므로 노드가 내려가 있으면 chain-unavailable이다.",
  })
  @ApiOkResponse({ type: MeResponse })
  @ApiProblems("account-withdrawn", "chain-unavailable")
  getMe(@WalletAddress() address: LowercaseAddress): Promise<MeResponse> {
    return this.users.getMe(address);
  }

  @Post()
  @RequireLogin()
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "가입 (이름·부서·연락처)",
    description:
      "로그인한 지갑으로 가입한다. 지갑 주소는 access 쿠키에서 읽고 소문자로 저장한다. 가입과 함께 이 브라우저의 첫 세션을 만들고 refresh 쿠키를 설정한다. 가입 정보(이름·부서·연락처)는 PATCH /api/me로 수정한다. 탈퇴 계정이면 account-withdrawn(403)이며, 다시 가입하지 않고 같은 지갑으로 로그인하면 복구된다.",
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
    "origin-not-allowed",
    "account-withdrawn",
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

  @Patch()
  @RequireRegistered()
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "내 정보 수정 (이름·부서·연락처)",
    description:
      "가입한 본인만 쓴다. 세 값을 함께 보내고 지갑 주소는 바꾸지 않는다(2026-10-22 결정). 탈퇴 계정이면 account-withdrawn이다.",
  })
  @ApiOkResponse({ type: UserProfile })
  @ApiProblems("validation-failed", "origin-not-allowed", "not-registered", "account-withdrawn")
  updateProfile(@CurrentUser() user: User, @Body() body: ProfileRequest): Promise<UserProfile> {
    return this.users.updateProfile(user.walletAddress, body);
  }

  @Post("withdraw")
  @RequireRegistered()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "회원 탈퇴 (계정 비활성화)",
    description:
      "users.is_user를 false로 두고, 로그인 외 API 요청은 account-withdrawn(403)으로 막는다. 신청·배지 이력은 그대로 둔다(배지는 체인에 남으므로 지우지 않는다). 그 사용자의 모든 세션(모든 브라우저·기기)을 끝내고 토큰 쿠키 두 개를 지운다. 다른 기기에 남은 access는 만료(15분)까지 유효하지만 account-withdrawn으로 막힌다. 같은 지갑으로 다시 로그인하면 계정을 복구하고 새 세션을 만든다. 관리자 지갑은 탈퇴할 수 없다(admin-withdrawal-denied).",
  })
  @ApiNoContentResponse({ description: "탈퇴 처리. 본문 없음, 토큰 쿠키를 지운다." })
  @ApiProblems(
    "origin-not-allowed",
    "not-registered",
    "account-withdrawn",
    "admin-withdrawal-denied",
    "chain-unavailable",
  )
  async withdraw(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.users.withdraw(user.walletAddress);
    clearAccessCookie(response);
    clearRefreshCookie(response);
  }
}
