// 로그인 nonce(백엔드 API 설계 4절): 서버 메모리, 1회용, 짧은 만료. DB에 두지 않는다.
// API를 재시작하면 사라지고, 진행 중이던 로그인만 다시 하면 된다. API는 프로세스 1개다.
import { Inject, Injectable } from "@nestjs/common";
import { generateSiweNonce } from "viem/siwe";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";

/** 보관할 nonce 수의 상한. 넘으면 가장 먼저 발급한 것부터 버린다(메모리 보호). */
const MAX_NONCES = 10_000;

export interface IssuedNonce {
  readonly nonce: string;
  readonly expiresAt: Date;
}

@Injectable()
export class NonceStore {
  /** nonce → 만료 시각(ms). 만료 시간이 모두 같아 넣은 순서가 만료 순서다. */
  private readonly nonces = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.ttlMs = config.nonceTtlMs;
  }

  issue(): IssuedNonce {
    const now = Date.now();
    this.removeExpired(now);
    if (this.nonces.size >= MAX_NONCES) {
      const oldest = this.nonces.keys().next();
      if (oldest.done !== true) {
        this.nonces.delete(oldest.value);
      }
    }
    const nonce = generateSiweNonce();
    const expiresAt = now + this.ttlMs;
    this.nonces.set(nonce, expiresAt);
    return { nonce, expiresAt: new Date(expiresAt) };
  }

  /**
   * nonce를 쓴다. 발급한 적이 있고 만료 전이면 true.
   * 결과와 관계없이 지우므로 같은 nonce는 한 번만 통과한다.
   */
  consume(nonce: string): boolean {
    const expiresAt = this.nonces.get(nonce);
    if (expiresAt === undefined) {
      return false;
    }
    this.nonces.delete(nonce);
    return Date.now() < expiresAt;
  }

  /** 보관 중인 nonce 수(시험용) */
  get size(): number {
    return this.nonces.size;
  }

  private removeExpired(now: number): void {
    for (const [nonce, expiresAt] of this.nonces) {
      if (expiresAt > now) {
        break;
      }
      this.nonces.delete(nonce);
    }
  }
}
