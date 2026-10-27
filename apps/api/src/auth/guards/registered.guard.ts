import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
} from "@nestjs/common";
import { ProblemException } from "../../common/problem/problem.ts";
import { type User, UsersRepository } from "../../users/users.repository.ts";
import type { AuthenticatedRequest } from "./login.guard.ts";

/** 가입 확인을 통과한 요청. 컨트롤러가 사용자 행을 읽는다. */
export interface RegisteredRequest extends AuthenticatedRequest {
  user?: User;
}

/**
 * 권한 "가입"(백엔드 API 설계 5절): 가입을 마친 사용자(users 행)여야 한다.
 * 가입 전에는 가입 외 기능이 없다(4절). LoginGuard 뒤에 둔다. 아니면 not-registered(403).
 * 탈퇴 계정(is_user = FALSE)이면 account-withdrawn(403)이다(2026-10-22 결정).
 */
@Injectable()
export class RegisteredGuard implements CanActivate {
  private readonly users: UsersRepository;

  constructor(users: UsersRepository) {
    this.users = users;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RegisteredRequest>();
    if (request.walletAddress === undefined) {
      throw new Error("RegisteredGuard는 LoginGuard 뒤에 둔다");
    }
    const user = await this.users.findByWalletAddress(request.walletAddress);
    if (user === null) {
      throw new ProblemException("not-registered");
    }
    if (!user.isUser) {
      throw new ProblemException("account-withdrawn");
    }
    request.user = user;
    return true;
  }
}

/** 가입한 사용자 행. RegisteredGuard를 거친 경로에서만 쓴다. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): User => {
    const { user } = context.switchToHttp().getRequest<RegisteredRequest>();
    if (user === undefined) {
      throw new Error("CurrentUser는 RegisteredGuard가 붙은 경로에서만 쓸 수 있다");
    }
    return user;
  },
);
