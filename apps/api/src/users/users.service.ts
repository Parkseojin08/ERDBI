import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import { type IssuedRefreshToken, TokenService } from "../auth/token.service.ts";
import { ProblemException } from "../common/problem.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { MeResponse } from "./dto/me.response.ts";
import type { SignupRequest } from "./dto/signup.request.ts";
import { type User, UsersRepository } from "./users.repository.ts";

function toMe(address: LowercaseAddress, user: User | null, isAdmin: boolean): MeResponse {
  return {
    address,
    registered: user !== null,
    isAdmin,
    user:
      user === null
        ? null
        : { id: user.id, name: user.name, department: user.department, contact: user.contact },
  };
}

export interface SignupResult {
  readonly me: MeResponse;
  /** 가입과 함께 발급한 refresh token. 해시는 users 행에 저장돼 있다 */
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
    return toMe(address, user, isAdmin);
  }

  /**
   * 가입(백엔드 API 설계 4절·4.1): users 행을 만들며 refresh token 해시를 함께 저장한다.
   * 지갑 주소는 로그인으로 검증된 소문자 값만 쓴다(요청 본문으로 받지 않는다).
   * 이미 가입한 지갑이면 already-registered(409).
   */
  async signup(address: LowercaseAddress, input: SignupRequest): Promise<SignupResult> {
    // 응답에 넣을 관리자 여부를 먼저 읽는다. 노드를 읽지 못하면 행을 만들기 전에 멈춘다.
    const isAdmin = await this.chain.isAdmin(address);
    const refresh = await this.tokens.issueRefreshToken(address);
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
      throw new ProblemException("already-registered");
    }
    return { me: toMe(address, user, isAdmin), refresh };
  }
}
