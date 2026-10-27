import { type CanActivate, type ExecutionContext, Injectable } from "@nestjs/common";
import { ProblemException } from "../../common/problem/problem.ts";
import { ChainService } from "../../infra/chain/chain.service.ts";
import type { AuthenticatedRequest } from "./login.guard.ts";

/**
 * 권한 "관리자"(백엔드 API 설계 4절): 요청마다 컨트랙트 관리자 확인 조회를 한다.
 * DB에도 JWT에도 역할을 두지 않으므로 등록·해제가 토큰 만료와 관계없이 바로 반영된다.
 * LoginGuard 뒤에 둔다. 관리자가 아니면 admin-required(403), 노드를 읽지 못하면 chain-unavailable(503).
 * 최종 판단은 컨트랙트가 한다. 이 검사는 사전 검사다.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly chain: ChainService;

  constructor(chain: ChainService) {
    this.chain = chain;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.walletAddress === undefined) {
      throw new Error("AdminGuard는 LoginGuard 뒤에 둔다");
    }
    if (!(await this.chain.isAdmin(request.walletAddress))) {
      throw new ProblemException("admin-required");
    }
    return true;
  }
}
