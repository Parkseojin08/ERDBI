import { Body, Controller, Header, HttpCode, Post, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiProblems } from "../common/problem.response.ts";
import { clearRefreshCookie, setAccessCookie, setRefreshCookie } from "./auth.cookies.ts";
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
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "로그인 (SIWE 메시지·서명 검증)",
    description:
      "메시지의 도메인·URI·Chain ID·nonce와 서명을 검증하고 access 쿠키를 설정한다. 가입한 지갑이면 refresh 쿠키도 설정하고(이전 refresh는 무효), 가입 전이면 refresh 쿠키를 지운다. nonce는 결과와 관계없이 한 번 쓰면 사라지므로, 실패하면 nonce부터 다시 받는다.",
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
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const result = await this.auth.login(body.message, body.signature);
    setAccessCookie(response, result.access);
    if (result.refresh === null) {
      // 같은 브라우저에 남은 다른 계정의 refresh 쿠키를 치운다.
      clearRefreshCookie(response);
    } else {
      setRefreshCookie(response, result.refresh);
    }
    return { address: result.address, registered: result.registered };
  }
}
