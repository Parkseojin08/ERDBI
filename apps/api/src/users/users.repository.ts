// users 테이블의 SQL(DB 테이블 목록 3.1). 이 테이블을 쓰는 SQL은 여기에만 둔다.
// 가입·로그인·탈퇴는 users와 user_session을 한 문장(CTE)으로 함께 바꾼다. 세션만 바꾸는 SQL은
// user-sessions.repository.ts에 있다.
// 지갑 주소는 소문자로 받는다(호출하는 쪽이 @erbdi/shared의 normalizeAddress로 바꾼다).
import type { LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseError, type Pool } from "pg";
import type { PageWindow } from "../common/pagination.ts";
import { PG_POOL } from "../infra/db/db.module.ts";

export interface User {
  readonly id: string;
  readonly name: string;
  readonly department: string;
  readonly contact: string;
  readonly walletAddress: LowercaseAddress;
  /** 사용 여부. false면 탈퇴 계정이다(로그인으로 복구하기 전까지 가입 기능을 쓰지 못한다) */
  readonly isUser: boolean;
}

/** 대상자 선택용 요약(관리자 목록). 연락처는 넣지 않는다. */
export interface UserSummary {
  readonly id: string;
  readonly name: string;
  readonly department: string;
}

/** 이름·부서·연락처. 수정과 가입이 같은 세 값을 쓴다. */
export interface UserProfileValues {
  readonly name: string;
  readonly department: string;
  readonly contact: string;
}

export interface NewUser {
  readonly name: string;
  readonly department: string;
  readonly contact: string;
  readonly walletAddress: LowercaseAddress;
}

/**
 * 새 세션(user_session 행, 0006): 로그인·가입 1번에 1개. refresh 원문이 아니라 SHA-256 해시(소문자 64자)와
 * 유휴·절대 만료를 저장한다. TokenService.issueSessionRefreshToken의 결과를 그대로 넘긴다.
 */
export interface NewUserSession {
  readonly sessionId: string;
  readonly hash: string;
  readonly expiresAt: Date;
  readonly absoluteExpiresAt: Date;
}

const USER_COLUMNS = `id, name, department, contact, wallet_address AS "walletAddress", is_user AS "isUser"`;

/** PostgreSQL unique_violation */
const UNIQUE_VIOLATION = "23505";

@Injectable()
export class UsersRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  async findByWalletAddress(walletAddress: LowercaseAddress): Promise<User | null> {
    const { rows } = await this.pool.query<User>(
      `SELECT ${USER_COLUMNS} FROM users WHERE wallet_address = $1`,
      [walletAddress],
    );
    return rows[0] ?? null;
  }

  /**
   * 가입: 사용자 행과 첫 세션 행을 한 문장으로 만든다(둘 다 만들어지거나 둘 다 없다).
   * 같은 지갑 주소가 이미 있으면 null을 돌려준다.
   */
  async create(user: NewUser, session: NewUserSession): Promise<User | null> {
    try {
      const { rows } = await this.pool.query<User>(
        `WITH created AS (
           INSERT INTO users (name, department, contact, wallet_address)
           VALUES ($1, $2, $3, $4)
           RETURNING ${USER_COLUMNS}
         ), started AS (
           INSERT INTO user_session (id, user_id, refresh_token_hash, expires_at, absolute_expires_at)
           SELECT $5, id, $6, $7, $8 FROM created
         )
         SELECT * FROM created`,
        [
          user.name,
          user.department,
          user.contact,
          user.walletAddress,
          session.sessionId,
          session.hash,
          session.expiresAt,
          session.absoluteExpiresAt,
        ],
      );
      return rows[0] ?? null;
    } catch (error) {
      if (error instanceof DatabaseError && error.code === UNIQUE_VIOLATION) {
        return null;
      }
      throw error;
    }
  }

  /**
   * 로그인: 새 세션 행을 더한다(여러 기기 동시 로그인, 2026-10-23 결정). 다른 세션은 그대로 둔다.
   * 그 사용자의 만료된 세션(유휴 또는 절대 만료가 지난 행)은 이때 지운다. 사용자가 없으면 false.
   * 탈퇴 계정이면 같은 지갑으로 로그인해 계정을 복구한다(is_user를 TRUE로 되돌린다, 2026-10-22 결정).
   */
  async startSession(walletAddress: LowercaseAddress, session: NewUserSession): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `WITH restored AS (
         UPDATE users SET is_user = TRUE WHERE wallet_address = $1 RETURNING id
       ), pruned AS (
         DELETE FROM user_session s USING restored
         WHERE s.user_id = restored.id
           AND (s.expires_at <= now() OR s.absolute_expires_at <= now())
       )
       INSERT INTO user_session (id, user_id, refresh_token_hash, expires_at, absolute_expires_at)
       SELECT $2, id, $3, $4, $5 FROM restored`,
      [
        walletAddress,
        session.sessionId,
        session.hash,
        session.expiresAt,
        session.absoluteExpiresAt,
      ],
    );
    return rowCount === 1;
  }

  /** 가입 정보 수정(이름·부서·연락처). 지갑 주소는 바꾸지 않는다. 수정한 행을 돌려주고, 없으면 null. */
  async updateProfile(
    walletAddress: LowercaseAddress,
    profile: UserProfileValues,
  ): Promise<User | null> {
    const { rows } = await this.pool.query<User>(
      `UPDATE users SET name = $2, department = $3, contact = $4
       WHERE wallet_address = $1
       RETURNING ${USER_COLUMNS}`,
      [walletAddress, profile.name, profile.department, profile.contact],
    );
    return rows[0] ?? null;
  }

  /**
   * 회원 탈퇴(계정 비활성화): is_user를 FALSE로 두고 그 사용자의 세션 행을 모두 지운다(모든 기기 로그아웃).
   * 신청·배지 이력은 그대로 둔다. 사용 중이던 행이면 true.
   */
  async withdraw(walletAddress: LowercaseAddress): Promise<boolean> {
    const { rows } = await this.pool.query<{ withdrawn: number }>(
      `WITH withdrawn AS (
         UPDATE users SET is_user = FALSE
         WHERE wallet_address = $1 AND is_user = TRUE
         RETURNING id
       ), ended AS (
         DELETE FROM user_session s USING withdrawn WHERE s.user_id = withdrawn.id
       )
       SELECT count(*)::int AS withdrawn FROM withdrawn`,
      [walletAddress],
    );
    return rows[0]?.withdrawn === 1;
  }

  /**
   * 가입 사용자 목록(관리자 대상자 선택용). 탈퇴 계정(is_user = FALSE)은 뺀다.
   * 이름 오름차순, 같은 이름이면 id 오름차순으로 순서를 고정한다.
   */
  async listRegistered(window: PageWindow): Promise<{ items: UserSummary[]; total: number }> {
    const [items, count] = await Promise.all([
      this.pool.query<UserSummary>(
        `SELECT id, name, department FROM users
         WHERE is_user = TRUE
         ORDER BY name ASC, id ASC
         LIMIT $1 OFFSET $2`,
        [window.limit, window.offset],
      ),
      this.pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM users WHERE is_user = TRUE`,
      ),
    ]);
    return { items: items.rows, total: count.rows[0]?.total ?? 0 };
  }
}
