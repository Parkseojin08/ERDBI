import type { LowercaseAddress } from "@erbdi/shared";
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { ProblemException } from "../../common/problem/problem.ts";
import { ACCESS_COOKIE } from "../auth.cookies.ts";
import { TokenService } from "../token/token.service.ts";

/** 로그인 확인을 통과한 요청. 뒤의 가드·컨트롤러가 지갑 주소를 읽는다. */
export interface AuthenticatedRequest extends Request {
  walletAddress?: LowercaseAddress;
}

/**
 * 권한 "로그인"(백엔드 API 설계 5절): access 쿠키의 JWT가 유효해야 한다.
 * 가입 여부는 보지 않는다. 쿠키가 없거나 만료·위조면 unauthenticated(401)이고,
 * 웹은 이 코드를 받으면 토큰 갱신을 시도한다(웹 앱 설계 6절).
 */
@Injectable()
export class LoginGuard implements CanActivate {
  private readonly tokens: TokenService;

  constructor(tokens: TokenService) {
    this.tokens = tokens;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token: unknown = request.cookies?.[ACCESS_COOKIE];
    const address = typeof token === "string" ? await this.tokens.verifyAccessToken(token) : null;
    if (address === null) {
      throw new ProblemException("unauthenticated");
    }
    request.walletAddress = address;
    return true;
  }
}

/** 로그인한 지갑 주소(소문자). LoginGuard를 거친 경로에서만 쓴다. */
export const WalletAddress = createParamDecorator(
  (_data: unknown, context: ExecutionContext): LowercaseAddress => {
    const { walletAddress } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (walletAddress === undefined) {
      throw new Error("WalletAddress는 LoginGuard가 붙은 경로에서만 쓸 수 있다");
    }
    return walletAddress;
  },
);
