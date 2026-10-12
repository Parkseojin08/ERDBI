// 토큰(백엔드 API 설계 4.1): JWT(HS256) 두 종류. 둘 다 지갑 주소만 담고(역할 없음),
// refresh는 식별자(jti)를 더한다. 비밀값은 둘을 따로 둔다.
// JWT 서명 비밀값은 블록체인 서명 키가 아니라 API 설정값이다(백엔드 API 설계 4절).
import { createHash, randomUUID } from "node:crypto";
import { isLowercaseAddress, type LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { errors, type JWTPayload, jwtVerify, SignJWT } from "jose";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";

const ALGORITHM = "HS256";

export interface IssuedAccessToken {
  readonly token: string;
  /** 쿠키 Max-Age에 쓸 수명(ms) */
  readonly maxAgeMs: number;
}

export interface IssuedRefreshToken extends IssuedAccessToken {
  /** users.refresh_token_hash에 넣을 값: 토큰 원문의 SHA-256(소문자 64자) */
  readonly hash: string;
  /** users.refresh_expires_at에 넣을 값. JWT의 exp와 같다 */
  readonly expiresAt: Date;
}

export interface VerifiedRefreshToken {
  readonly address: LowercaseAddress;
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

@Injectable()
export class TokenService {
  private readonly accessKey: Uint8Array;
  private readonly refreshKey: Uint8Array;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const encoder = new TextEncoder();
    this.accessKey = encoder.encode(config.jwtAccessSecret);
    this.refreshKey = encoder.encode(config.jwtRefreshSecret);
    this.accessTtlMs = config.accessTokenTtlMs;
    this.refreshTtlMs = config.refreshTokenTtlMs;
  }

  async issueAccessToken(address: LowercaseAddress): Promise<IssuedAccessToken> {
    const { token } = await this.sign(address, this.accessKey, this.accessTtlMs);
    return { token, maxAgeMs: this.accessTtlMs };
  }

  async issueRefreshToken(address: LowercaseAddress): Promise<IssuedRefreshToken> {
    const { token, expiresAt } = await this.sign(
      address,
      this.refreshKey,
      this.refreshTtlMs,
      randomUUID(),
    );
    return { token, maxAgeMs: this.refreshTtlMs, hash: hashRefreshToken(token), expiresAt };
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
   * 만료·재사용·로그아웃은 users의 해시·만료 시각과 맞춰 보는 회전 UPDATE가 판단한다(4.1).
   * 서명이 맞지 않거나 형식이 틀리면 null.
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
    return address === null ? null : { address, hash: hashRefreshToken(token) };
  }

  private async sign(
    address: LowercaseAddress,
    key: Uint8Array,
    ttlMs: number,
    jti?: string,
  ): Promise<{ token: string; expiresAt: Date }> {
    // JWT의 시각은 초 단위다. DB 만료 시각과 쿠키 수명이 같은 값이 되도록 초로 맞춘다.
    const issuedAtSeconds = Math.floor(Date.now() / 1000);
    const expiresAtSeconds = issuedAtSeconds + Math.floor(ttlMs / 1000);
    const jwt = new SignJWT()
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(address)
      .setIssuedAt(issuedAtSeconds)
      .setExpirationTime(expiresAtSeconds);
    if (jti !== undefined) {
      jwt.setJti(jti);
    }
    return { token: await jwt.sign(key), expiresAt: new Date(expiresAtSeconds * 1000) };
  }
}
