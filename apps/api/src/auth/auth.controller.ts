import { Body, Controller, Header, HttpCode, Post, Req, Res } from "@nestjs/common";
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { JsonBody } from "../common/json-body.interceptor.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { ProblemException } from "../common/problem/problem.ts";
import {
  clearAccessCookie,
  clearRefreshCookie,
  REFRESH_COOKIE,
  setAccessCookie,
  setRefreshCookie,
} from "./auth.cookies.ts";
import { AuthService } from "./auth.service.ts";
import { LoginRequest } from "./dto/login.request.ts";
import { LoginResponse } from "./dto/login.response.ts";
import { NonceResponse } from "./dto/nonce.response.ts";
import { NonceStore } from "./nonce.store.ts";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  private readonly nonces: NonceStore;
  private readonly auth: AuthService;

  constructor(nonces: NonceStore, auth: AuthService) {
    this.nonces = nonces;
    this.auth = auth;
  }

  @Post("nonce")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "1회용 nonce 발급",
    description:
      "로그인 메시지에 넣을 nonce를 발급한다. 서버 메모리에 두므로 API를 재시작하면 사라진다.",
  })
  @ApiOkResponse({ type: NonceResponse })
  @ApiProblems("origin-not-allowed")
  issueNonce(): NonceResponse {
    const { nonce, expiresAt } = this.nonces.issue();
    return { nonce, expiresAt: expiresAt.toISOString() };
  }

  @Post("login")
  @HttpCode(200)
  @JsonBody()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "로그인 (SIWE 메시지·서명 검증)",
    description:
      "메시지의 도메인·URI·Chain ID·nonce와 서명을 검증하고 access 쿠키를 설정한다. 가입한 지갑이면 새 세션을 만들고 refresh 쿠키도 설정한다. 같은 지갑의 다른 브라우저·기기 세션은 그대로 유지된다(여러 기기 동시 로그인). 이 브라우저에 refresh 쿠키가 있었으면 그 세션은 끝낸다. 가입 전이면 refresh 쿠키를 지운다. 탈퇴 계정이면 계정을 복구한다. nonce는 결과와 관계없이 한 번 쓰면 사라지므로, 실패하면 nonce부터 다시 받는다.",
  })
  @ApiOkResponse({
    type: LoginResponse,
    headers: {
      "Set-Cookie": {
        description:
          "erbdi_access(항상), erbdi_refresh(registered가 true일 때 설정, false일 때 삭제). 속성은 이 명세의 설명 '쿠키' 참조.",
        schema: { type: "string" },
      },
    },
  })
  @ApiProblems(
    "validation-failed",
    "siwe-message-invalid",
    "siwe-domain-mismatch",
    "siwe-chain-mismatch",
    "nonce-invalid",
    "signature-invalid",
    "origin-not-allowed",
  )
  async login(
    @Body() body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const result = await this.auth.login(
      body.message,
      body.signature,
      request.cookies?.[REFRESH_COOKIE],
    );
    setAccessCookie(response, result.access);
    if (result.refresh === null) {
      // 같은 브라우저에 남은 다른 계정의 refresh 쿠키를 치운다.
      clearRefreshCookie(response);
    } else {
      setRefreshCookie(response, result.refresh);
    }
    return { address: result.address, registered: result.registered };
  }

  @Post("refresh")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({
    summary: "토큰 갱신 (refresh 회전)",
    description:
      "refresh 쿠키로 새 access·refresh 쿠키를 받는다. 쓴 refresh는 무효가 된다. 세션의 절대 만료(로그인한 때부터 설정값 `REFRESH_ABSOLUTE_TTL`, 기본 30일)는 회전해도 늘지 않으므로, 새 refresh의 만료는 min(지금 + `REFRESH_TOKEN_TTL`, 절대 만료)다. 이전 refresh를 다시 쓰거나(재사용) 만료·로그아웃된 refresh면 그 세션만 무효로 하고 두 쿠키를 지운다. 같은 지갑의 다른 브라우저·기기 세션은 영향을 받지 않는다. 이때는 다시 로그인해야 한다. 같은 브라우저의 여러 탭은 Web Locks로 갱신을 하나씩 처리해야 한다(동시에 보내면 늦은 쪽이 재사용으로 처리된다).",
  })
  @ApiNoContentResponse({
    description: "갱신됨. 본문 없음.",
    headers: {
      "Set-Cookie": {
        description: "erbdi_access, erbdi_refresh(새 값). 속성은 이 명세의 설명 '쿠키' 참조.",
        schema: { type: "string" },
      },
    },
  })
  @ApiProblems("refresh-token-invalid", "origin-not-allowed")
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    try {
      const result = await this.auth.refresh(request.cookies?.[REFRESH_COOKIE]);
      setAccessCookie(response, result.access);
      setRefreshCookie(response, result.refresh);
    } catch (error) {
      if (error instanceof ProblemException && error.code === "refresh-token-invalid") {
        // 쓸 수 없는 토큰이 브라우저에 남지 않게 지운다. 오류 응답에 함께 실린다.
        clearAccessCookie(response);
        clearRefreshCookie(response);
      }
      throw error;
    }
  }

  @Post("logout")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "로그아웃",
    description:
      "refresh 쿠키의 세션만 끝내고(세션 행 삭제) 두 쿠키를 지운다. 같은 지갑의 다른 브라우저·기기 세션은 유지된다. 쿠키가 없거나 만료됐어도 204다. 이미 발급된 access는 만료(15분)까지 서버에서는 유효하지만 쿠키는 지워진다. 지갑 계정이 바뀌면 웹이 이 경로를 부른 뒤 다시 로그인한다.",
  })
  @ApiNoContentResponse({
    description: "로그아웃됨. 본문 없음.",
    headers: {
      "Set-Cookie": {
        description: "erbdi_access, erbdi_refresh 삭제(빈 값, 만료 시각 1970-01-01).",
        schema: { type: "string" },
      },
    },
  })
  @ApiProblems("origin-not-allowed")
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(request.cookies?.[REFRESH_COOKIE]);
    clearAccessCookie(response);
    clearRefreshCookie(response);
  }
}
