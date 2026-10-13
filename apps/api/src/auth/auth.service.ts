import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import type { Hex } from "viem";
import { UsersRepository } from "../users/users.repository.ts";
import { SiweVerifier } from "./siwe.verifier.ts";
import { type IssuedAccessToken, type IssuedRefreshToken, TokenService } from "./token.service.ts";

export interface LoginResult {
  readonly address: LowercaseAddress;
  /** 가입(users 행)을 마친 지갑인지 */
  readonly registered: boolean;
  readonly access: IssuedAccessToken;
  /** 가입 전에는 저장할 곳이 없어 발급하지 않는다(백엔드 API 설계 4.1) */
  readonly refresh: IssuedRefreshToken | null;
}

@Injectable()
export class AuthService {
  private readonly siwe: SiweVerifier;
  private readonly tokens: TokenService;
  private readonly users: UsersRepository;

  constructor(siwe: SiweVerifier, tokens: TokenService, users: UsersRepository) {
    this.siwe = siwe;
    this.tokens = tokens;
    this.users = users;
  }

  /**
   * 로그인: 메시지·서명을 검증하고 access token을 발급한다.
   * 가입한 사용자면 refresh token도 발급해 users에 해시를 저장한다. 이전 refresh는 덮어쓴다.
   */
  async login(message: string, signature: Hex): Promise<LoginResult> {
    const address = await this.siwe.verify(message, signature);
    const access = await this.tokens.issueAccessToken(address);
    const refresh = await this.tokens.issueRefreshToken(address);
    const registered = await this.users.setRefreshToken(address, refresh);
    return { address, registered, access, refresh: registered ? refresh : null };
  }
}
