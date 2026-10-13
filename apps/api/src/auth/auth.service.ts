import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import type { Hex } from "viem";
import { ProblemException } from "../common/problem.ts";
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

export interface RefreshResult {
  readonly access: IssuedAccessToken;
  readonly refresh: IssuedRefreshToken;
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

  /**
   * 갱신(백엔드 API 설계 4.1 회전): 새 refresh를 발급하고 이전 것은 무효로 한다.
   * users의 해시가 요청 refresh의 해시와 같고 만료 전일 때만 새 해시로 바꾼다(UPDATE … WHERE, 1건).
   * 0건이면 재사용·만료·로그아웃으로 보고 그 사용자의 해시를 비운다. 다시 로그인해야 한다.
   * @param token refresh 쿠키 값. 쿠키가 없으면 문자열이 아니다.
   */
  async refresh(token: unknown): Promise<RefreshResult> {
    const presented =
      typeof token === "string" ? await this.tokens.verifyRefreshToken(token) : null;
    if (presented === null) {
      // 서명이 맞지 않으면 누구의 토큰인지 믿을 수 없으므로 DB는 건드리지 않는다.
      throw new ProblemException("refresh-token-invalid");
    }
    const next = await this.tokens.issueRefreshToken(presented.address);
    const rotated = await this.users.rotateRefreshToken(presented.address, presented.hash, next);
    if (!rotated) {
      await this.users.clearRefreshToken(presented.address);
      throw new ProblemException("refresh-token-invalid");
    }
    return { access: await this.tokens.issueAccessToken(presented.address), refresh: next };
  }

  /**
   * 로그아웃(백엔드 API 설계 4.1): 그 사용자의 refresh 해시를 비운다. 쿠키는 컨트롤러가 지운다.
   * access 쿠키가 유효하면 그 지갑, 아니면(만료 등) refresh 쿠키의 서명으로 지갑을 확인한다.
   * 둘 다 없거나 위조면 비울 대상이 없으므로 아무것도 하지 않는다.
   */
  async logout(accessToken: unknown, refreshToken: unknown): Promise<void> {
    const address =
      (typeof accessToken === "string" ? await this.tokens.verifyAccessToken(accessToken) : null) ??
      (typeof refreshToken === "string"
        ? (await this.tokens.verifyRefreshToken(refreshToken))?.address
        : undefined);
    if (address !== undefined && address !== null) {
      await this.users.clearRefreshToken(address);
    }
  }
}
