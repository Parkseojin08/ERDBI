import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import type { Hex } from "viem";
import { ProblemException } from "../common/problem/problem.ts";
import { UserSessionsRepository } from "../users/user-sessions.repository.ts";
import { UsersRepository } from "../users/users.repository.ts";
import { SiweVerifier } from "./siwe.verifier.ts";
import {
  type IssuedAccessToken,
  type IssuedRefreshToken,
  TokenService,
} from "./token/token.service.ts";

export interface LoginResult {
  readonly address: LowercaseAddress;
  /** 가입(users 행)을 마친 지갑인지 */
  readonly registered: boolean;
  readonly access: IssuedAccessToken;
  /** 가입 전에는 세션을 만들 사용자 행이 없어 발급하지 않는다(백엔드 API 설계 4.1) */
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
  private readonly sessions: UserSessionsRepository;

  constructor(
    siwe: SiweVerifier,
    tokens: TokenService,
    users: UsersRepository,
    sessions: UserSessionsRepository,
  ) {
    this.siwe = siwe;
    this.tokens = tokens;
    this.users = users;
    this.sessions = sessions;
  }

  /**
   * 로그인: 메시지·서명을 검증하고 access token을 발급한다.
   * 가입한 사용자면 새 세션을 만들고 그 refresh를 발급한다. 다른 기기의 세션은 그대로 둔다(2026-10-23 결정).
   * 이 브라우저가 가진 refresh(쿠키는 응답에서 바뀌거나 지워진다)의 세션은 서명을 확인한 뒤 지운다.
   * @param presentedRefresh 요청에 실린 refresh 쿠키 값. 없으면 문자열이 아니다.
   */
  async login(message: string, signature: Hex, presentedRefresh: unknown): Promise<LoginResult> {
    const address = await this.siwe.verify(message, signature);
    await this.endPresentedSession(presentedRefresh);
    const access = await this.tokens.issueAccessToken(address);
    const refresh = await this.tokens.issueSessionRefreshToken(address);
    const registered = await this.users.startSession(address, refresh);
    return { address, registered, access, refresh: registered ? refresh : null };
  }

  /**
   * 갱신(백엔드 API 설계 4.1 회전): 같은 세션의 새 refresh를 발급하고 이전 것은 무효로 한다.
   * 세션(sid)의 해시가 요청 refresh의 해시와 같고 유휴·절대 만료 전일 때만 새 해시로 바꾼다(UPDATE … WHERE, 1건).
   * 새 만료는 min(지금 + 유휴 수명, 절대 만료)라 회전으로 절대 만료를 넘기지 못한다.
   * 0건이면 재사용(이미 회전한 이전 refresh)·만료로 보고 그 세션만 지운다. 다른 기기의 세션은 그대로다.
   * @param token refresh 쿠키 값. 쿠키가 없으면 문자열이 아니다.
   */
  async refresh(token: unknown): Promise<RefreshResult> {
    const presented =
      typeof token === "string" ? await this.tokens.verifyRefreshToken(token) : null;
    if (presented === null) {
      // 서명이 맞지 않으면 누구의 토큰인지 믿을 수 없으므로 DB는 건드리지 않는다.
      throw new ProblemException("refresh-token-invalid");
    }
    const session = await this.sessions.find(presented.sessionId, presented.address);
    if (session === null) {
      // 로그아웃·탈퇴·재사용 감지로 이미 지운 세션이다.
      throw new ProblemException("refresh-token-invalid");
    }
    const next = await this.tokens.issueRefreshToken(
      presented.address,
      presented.sessionId,
      session.absoluteExpiresAt,
    );
    if (!(await this.sessions.rotate(presented.sessionId, presented.hash, next))) {
      await this.sessions.delete(presented.sessionId, presented.address);
      throw new ProblemException("refresh-token-invalid");
    }
    return { access: await this.tokens.issueAccessToken(presented.address), refresh: next };
  }

  /**
   * 로그아웃(백엔드 API 설계 4.1): refresh 쿠키가 가리키는 세션 행만 지운다(다른 기기는 유지).
   * 쿠키는 컨트롤러가 지운다. refresh는 만료됐어도 서명이 맞으면 그 세션을 지운다.
   * refresh가 없거나 위조면 지울 세션이 없으므로 아무것도 하지 않는다. access는 만료(15분)까지 서버에서 유효하다.
   */
  async logout(refreshToken: unknown): Promise<void> {
    await this.endPresentedSession(refreshToken);
  }

  private async endPresentedSession(refreshToken: unknown): Promise<void> {
    const presented =
      typeof refreshToken === "string" ? await this.tokens.verifyRefreshToken(refreshToken) : null;
    if (presented !== null) {
      // 세션 주인이 토큰의 지갑 주소와 다르면 지우지 않는다(남의 세션은 그 주인의 유휴 만료로 정리된다).
      await this.sessions.delete(presented.sessionId, presented.address);
    }
  }
}
