// user_session 테이블의 SQL(0006, 2026-10-23 결정: 여러 기기 동시 로그인). 세션 행 1개 = 로그인 1번(기기 1개).
// 세션을 만드는 가입·로그인과 모두 지우는 탈퇴는 users와 한 문장으로 바꾸므로 users.repository.ts에 있다.
// 여기에는 세션 하나만 다루는 회전·삭제를 둔다.
import type { LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";
import { PG_POOL } from "../infra/db/db.module.ts";

/** 회전에 필요한 세션 값. 해시 비교와 만료 판정은 회전 UPDATE가 한다. */
export interface UserSessionRef {
  /** 절대 만료. 회전해도 바뀌지 않는다 */
  readonly absoluteExpiresAt: Date;
}

/** 회전한 refresh: 새 해시와 새 유휴 만료(절대 만료를 넘지 않는다) */
export interface RotatedRefresh {
  readonly hash: string;
  readonly expiresAt: Date;
}

@Injectable()
export class UserSessionsRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  /**
   * 세션을 찾는다. 세션 주인이 refresh의 지갑 주소와 같을 때만 돌려주고, 없으면 null.
   * 탈퇴 계정은 세션 행이 없으므로 null이다.
   */
  async find(sessionId: string, walletAddress: LowercaseAddress): Promise<UserSessionRef | null> {
    const { rows } = await this.pool.query<UserSessionRef>(
      `SELECT s.absolute_expires_at AS "absoluteExpiresAt"
       FROM user_session s JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND u.wallet_address = $2`,
      [sessionId, walletAddress],
    );
    return rows[0] ?? null;
  }

  /**
   * 회전(백엔드 API 설계 4.1): 그 세션의 해시가 요청한 refresh의 해시와 같고 유휴·절대 만료 전일 때만
   * 새 해시·만료로 바꾼다(UPDATE … WHERE). 1건이면 true, 0건(재사용·만료·삭제됨)이면 false.
   */
  async rotate(sessionId: string, currentHash: string, next: RotatedRefresh): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE user_session
       SET refresh_token_hash = $3, expires_at = $4, last_used_at = now()
       WHERE id = $1 AND refresh_token_hash = $2
         AND expires_at > now() AND absolute_expires_at > now()`,
      [sessionId, currentHash, next.hash, next.expiresAt],
    );
    return rowCount === 1;
  }

  /**
   * 로그아웃·로그인 때 이전 세션 정리·재사용 감지·만료: 그 세션 행만 지운다. 같은 사용자의 다른 세션은 그대로다.
   * 세션 주인이 refresh의 지갑 주소(sub)와 같을 때만 지운다. 주인이 다르면 아무것도 지우지 않는다.
   */
  async delete(sessionId: string, walletAddress: LowercaseAddress): Promise<void> {
    await this.pool.query(
      `DELETE FROM user_session
       WHERE id = $1 AND user_id = (SELECT id FROM users WHERE wallet_address = $2)`,
      [sessionId, walletAddress],
    );
  }
}
