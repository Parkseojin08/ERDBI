import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import { type IssuedRefreshToken, TokenService } from "../auth/token/token.service.ts";
import { type Page, type PageRequest, toPageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { MeResponse } from "./dto/me.response.ts";
import type { ProfileRequest } from "./dto/profile.request.ts";
import type { SignupRequest } from "./dto/signup.request.ts";
import {
  type User,
  type UserProfileValues,
  type UserSummary,
  UsersRepository,
} from "./users.repository.ts";

function toMe(address: LowercaseAddress, user: User | null, isAdmin: boolean): MeResponse {
  return {
    address,
    registered: user !== null,
    isAdmin,
    user:
      user === null
        ? null
        : { name: user.name, department: user.department, contact: user.contact },
  };
}

export interface SignupResult {
  readonly me: MeResponse;
  /** 가입과 함께 발급한 첫 세션의 refresh token. 해시는 user_session 행에 저장돼 있다 */
  readonly refresh: IssuedRefreshToken;
}

@Injectable()
export class UsersService {
  private readonly users: UsersRepository;
  private readonly chain: ChainService;
  private readonly tokens: TokenService;

  constructor(users: UsersRepository, chain: ChainService, tokens: TokenService) {
    this.users = users;
    this.chain = chain;
    this.tokens = tokens;
  }

  /** 내 정보: 가입 정보는 DB, 관리자 여부는 컨트랙트에서 읽는다(DB에 역할을 두지 않는다). */
  async getMe(address: LowercaseAddress): Promise<MeResponse> {
    const [user, isAdmin] = await Promise.all([
      this.users.findByWalletAddress(address),
      this.chain.isAdmin(address),
    ]);
    if (user !== null && !user.isUser) {
      throw new ProblemException("account-withdrawn");
    }
    return toMe(address, user, isAdmin);
  }

  /**
   * 가입 정보 수정(2026-10-22 결정): 이름·부서·연락처만 바꾼다. 지갑 주소는 바꾸지 않는다.
   * 수정한 값을 돌려준다. RegisteredGuard 뒤에서만 부른다.
   */
  async updateProfile(
    address: LowercaseAddress,
    input: ProfileRequest,
  ): Promise<UserProfileValues> {
    const updated = await this.users.updateProfile(address, {
      name: input.name,
      department: input.department,
      contact: input.contact,
    });
    if (updated === null) {
      throw new ProblemException("not-registered");
    }
    return { name: updated.name, department: updated.department, contact: updated.contact };
  }

  /**
   * 사용자 목록(2026-10-22 사용자 결정): 관리자 신청 화면의 대상자 select용.
   * 가입한 사용자 전체(신청 기록 유무와 무관), 탈퇴 계정 제외. AdminGuard 뒤에서만 부른다.
   */
  async listRegistered(page: PageRequest): Promise<Page<UserSummary>> {
    const window = toPageWindow(page);
    const { items, total } = await this.users.listRegistered(window);
    return { items, total, page: page.page, size: page.size };
  }

  /**
   * 회원 탈퇴(2026-10-22 결정): 계정을 비활성화한다. 신청·배지 이력은 두고, 그 사용자의 세션을 모두 지운다.
   * 관리자 지갑은 탈퇴할 수 없다. 관리자 판정은 컨트랙트(isAdmin)로 한다.
   */
  async withdraw(address: LowercaseAddress): Promise<void> {
    if (await this.chain.isAdmin(address)) {
      throw new ProblemException("admin-withdrawal-denied");
    }
    if (!(await this.users.withdraw(address))) {
      throw new ProblemException("not-registered");
    }
  }

  /**
   * 가입(백엔드 API 설계 4절·4.1): users 행과 첫 세션(user_session, refresh token 해시)을 함께 만든다.
   * 지갑 주소는 로그인으로 검증된 소문자 값만 쓴다(요청 본문으로 받지 않는다).
   * 이미 가입한 지갑이면 already-registered(409), 탈퇴 계정이면 account-withdrawn(403)이다.
   * 탈퇴 계정은 다시 가입하지 않고 같은 지갑으로 로그인해 복구한다(2026-10-22 결정).
   */
  async signup(address: LowercaseAddress, input: SignupRequest): Promise<SignupResult> {
    const existing = await this.users.findByWalletAddress(address);
    if (existing !== null) {
      throw new ProblemException(existing.isUser ? "already-registered" : "account-withdrawn");
    }
    // 응답에 넣을 관리자 여부를 먼저 읽는다. 노드를 읽지 못하면 행을 만들기 전에 멈춘다.
    const isAdmin = await this.chain.isAdmin(address);
    const refresh = await this.tokens.issueSessionRefreshToken(address);
    const user = await this.users.create(
      {
        name: input.name,
        department: input.department,
        contact: input.contact,
        walletAddress: address,
      },
      refresh,
    );
    if (user === null) {
      // 확인과 생성 사이에 같은 지갑의 행이 생긴 경우다. 그 행의 상태로 다시 판정한다.
      const raced = await this.users.findByWalletAddress(address);
      throw new ProblemException(
        raced !== null && !raced.isUser ? "account-withdrawn" : "already-registered",
      );
    }
    return { me: toMe(address, user, isAdmin), refresh };
  }
}
