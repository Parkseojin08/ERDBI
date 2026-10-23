// 토큰(백엔드 API 설계 4.1): JWT(HS256) 두 종류. 둘 다 지갑 주소만 담고(역할 없음),
// refresh는 토큰 식별자(jti)와 세션 식별자(sid, user_session.id)를 더한다. 비밀값은 둘을 따로 둔다.
// sid는 토큰이 어느 로그인(기기)에 속하는지 가리키는 식별자이고 주소 외 사용자 정보가 아니다(2026-10-23 결정).
// JWT 서명 비밀값은 블록체인 서명 키가 아니라 API 설정값이다(백엔드 API 설계 4절).
import { createHash, randomUUID, randomUUIDv7 } from "node:crypto";
import { isLowercaseAddress, type LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { errors, type JWTPayload, jwtVerify, SignJWT } from "jose";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";

const ALGORITHM = "HS256";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface IssuedAccessToken {
  readonly token: string;
  /** 쿠키 Max-Age에 쓸 수명(ms) */
  readonly maxAgeMs: number;
}

export interface IssuedRefreshToken extends IssuedAccessToken {
  /** 세션 식별자(user_session.id). 토큰의 sid와 같다 */
  readonly sessionId: string;
  /** user_session.refresh_token_hash에 넣을 값: 토큰 원문의 SHA-256(소문자 64자) */
  readonly hash: string;
  /** user_session.expires_at에 넣을 값. JWT의 exp와 같고 절대 만료를 넘지 않는다 */
  readonly expiresAt: Date;
}

/** 새 세션(로그인·가입)의 첫 refresh. 절대 만료는 이때 정해지고 회전해도 바뀌지 않는다. */
export interface IssuedSessionRefreshToken extends IssuedRefreshToken {
  /** user_session.absolute_expires_at에 넣을 값 */
  readonly absoluteExpiresAt: Date;
}

export interface VerifiedRefreshToken {
  readonly address: LowercaseAddress;
  readonly sessionId: string;
  readonly hash: string;
}

/** refresh token 원문의 SHA-256 해시(소문자 16진수 64자). DB에는 이 값만 둔다. */
export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function addressOf(payload: JWTPayload | undefined): LowercaseAddress | null {
  const subject = payload?.sub;
  return subject !== undefined && isLowercaseAddress(subject) ? subject : null;
}

function sessionIdOf(payload: JWTPayload | undefined): string | null {
  const sid = payload?.sid;
  return typeof sid === "string" && UUID_PATTERN.test(sid) ? sid : null;
}

/** JWT의 시각은 초 단위다. DB 만료 시각과 쿠키 수명이 같은 값이 되도록 초로 맞춘다. */
function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

@Injectable()
export class TokenService {
  private readonly accessKey: Uint8Array;
  private readonly refreshKey: Uint8Array;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;
  private readonly refreshAbsoluteTtlMs: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const encoder = new TextEncoder();
    this.accessKey = encoder.encode(config.jwtAccessSecret);
    this.refreshKey = encoder.encode(config.jwtRefreshSecret);
    this.accessTtlMs = config.accessTokenTtlMs;
    this.refreshTtlMs = config.refreshTokenTtlMs;
    this.refreshAbsoluteTtlMs = config.refreshAbsoluteTtlMs;
  }

  async issueAccessToken(address: LowercaseAddress): Promise<IssuedAccessToken> {
    const issuedAtSeconds = nowSeconds();
    const expiresAtSeconds = issuedAtSeconds + Math.floor(this.accessTtlMs / 1000);
    const token = await this.sign(address, this.accessKey, issuedAtSeconds, expiresAtSeconds);
    return { token, maxAgeMs: this.accessTtlMs };
  }

  /**
   * 새 세션(로그인·가입)의 첫 refresh를 발급한다. 세션 식별자는 UUID v7로 새로 만든다.
   * 절대 만료 = 발급 시각 + REFRESH_ABSOLUTE_TTL, 유휴 만료 = min(발급 시각 + REFRESH_TOKEN_TTL, 절대 만료).
   */
  async issueSessionRefreshToken(address: LowercaseAddress): Promise<IssuedSessionRefreshToken> {
    const issuedAtSeconds = nowSeconds();
    const absoluteExpiresAt = new Date(
      (issuedAtSeconds + Math.floor(this.refreshAbsoluteTtlMs / 1000)) * 1000,
    );
    const refresh = await this.issueRefresh(
      address,
      randomUUIDv7(),
      absoluteExpiresAt,
      issuedAtSeconds,
    );
    return { ...refresh, absoluteExpiresAt };
  }

  /**
   * 회전: 같은 세션의 다음 refresh를 발급한다. 새 만료는 min(지금 + REFRESH_TOKEN_TTL, 절대 만료)다.
   * 절대 만료가 이미 지났는지는 호출하는 쪽(세션 저장소의 회전 UPDATE)이 판정한다.
   */
  issueRefreshToken(
    address: LowercaseAddress,
    sessionId: string,
    absoluteExpiresAt: Date,
  ): Promise<IssuedRefreshToken> {
    return this.issueRefresh(address, sessionId, absoluteExpiresAt, nowSeconds());
  }

  /** access token이 유효(서명·만료)하면 지갑 주소, 아니면 null. */
  async verifyAccessToken(token: string): Promise<LowercaseAddress | null> {
    try {
      const { payload } = await jwtVerify(token, this.accessKey, { algorithms: [ALGORITHM] });
      return addressOf(payload);
    } catch {
      return null;
    }
  }

  /**
   * refresh token의 서명을 확인한다. 만료 여부는 여기서 보지 않는다:
   * 만료·재사용·로그아웃은 user_session의 해시·만료 시각과 맞춰 보는 회전 UPDATE가 판단한다(4.1).
   * 서명이 맞지 않거나 형식이 틀리면(지갑 주소나 sid가 없는 이전 형식 포함) null.
   */
  async verifyRefreshToken(token: string): Promise<VerifiedRefreshToken | null> {
    let payload: JWTPayload | undefined;
    try {
      ({ payload } = await jwtVerify(token, this.refreshKey, { algorithms: [ALGORITHM] }));
    } catch (error) {
      if (!(error instanceof errors.JWTExpired)) {
        return null;
      }
      payload = error.payload;
    }
    const address = addressOf(payload);
    const sessionId = sessionIdOf(payload);
    return address === null || sessionId === null
      ? null
      : { address, sessionId, hash: hashRefreshToken(token) };
  }

  private async issueRefresh(
    address: LowercaseAddress,
    sessionId: string,
    absoluteExpiresAt: Date,
    issuedAtSeconds: number,
  ): Promise<IssuedRefreshToken> {
    const expiresAtSeconds = Math.min(
      issuedAtSeconds + Math.floor(this.refreshTtlMs / 1000),
      Math.floor(absoluteExpiresAt.getTime() / 1000),
    );
    const token = await this.sign(address, this.refreshKey, issuedAtSeconds, expiresAtSeconds, {
      jti: randomUUID(),
      sid: sessionId,
    });
    return {
      token,
      // 쿠키도 DB 만료 시각에 맞춰 사라지게 한다. 절대 만료가 가까우면 유휴 수명보다 짧다.
      maxAgeMs: Math.max(0, expiresAtSeconds - issuedAtSeconds) * 1000,
      sessionId,
      hash: hashRefreshToken(token),
      expiresAt: new Date(expiresAtSeconds * 1000),
    };
  }

  private sign(
    address: LowercaseAddress,
    key: Uint8Array,
    issuedAtSeconds: number,
    expiresAtSeconds: number,
    refresh?: { readonly jti: string; readonly sid: string },
  ): Promise<string> {
    const jwt = new SignJWT(refresh === undefined ? {} : { sid: refresh.sid })
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(address)
      .setIssuedAt(issuedAtSeconds)
      .setExpirationTime(expiresAtSeconds);
    if (refresh !== undefined) {
      jwt.setJti(refresh.jti);
    }
    return jwt.sign(key);
  }
}
