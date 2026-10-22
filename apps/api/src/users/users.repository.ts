// users 테이블의 SQL(DB 테이블 목록 3.1). 이 테이블을 쓰는 SQL은 여기에만 둔다.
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

/** 저장할 refresh token: 원문이 아니라 SHA-256 해시(소문자 64자)와 만료 시각 */
export interface StoredRefreshToken {
  readonly hash: string;
  readonly expiresAt: Date;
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
   * 가입: 사용자 행을 만들며 refresh token도 함께 저장한다.
   * 같은 지갑 주소가 이미 있으면 null을 돌려준다.
   */
  async create(user: NewUser, refresh: StoredRefreshToken): Promise<User | null> {
    try {
      const { rows } = await this.pool.query<User>(
        `INSERT INTO users
           (name, department, contact, wallet_address, refresh_token_hash, refresh_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${USER_COLUMNS}`,
        [
          user.name,
          user.department,
          user.contact,
          user.walletAddress,
          refresh.hash,
          refresh.expiresAt,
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
   * 로그인: 새 refresh token으로 덮어쓴다(사용자당 1개). 사용자가 없으면 false.
   * 탈퇴 계정이면 같은 지갑으로 로그인해 계정을 복구한다(is_user를 TRUE로 되돌린다, 2026-10-22 결정).
   */
  async setRefreshToken(
    walletAddress: LowercaseAddress,
    refresh: StoredRefreshToken,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE users SET refresh_token_hash = $2, refresh_expires_at = $3, is_user = TRUE
       WHERE wallet_address = $1`,
      [walletAddress, refresh.hash, refresh.expiresAt],
    );
    return rowCount === 1;
  }

  /**
   * 회전(백엔드 API 설계 4.1): 저장된 해시가 요청한 refresh의 해시와 같고 만료 전일 때만
   * 새 해시로 바꾼다. 바꾼 행이 1건이면 true, 0건(재사용·만료·로그아웃)이면 false.
   */
  async rotateRefreshToken(
    walletAddress: LowercaseAddress,
    currentHash: string,
    next: StoredRefreshToken,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE users SET refresh_token_hash = $3, refresh_expires_at = $4
       WHERE wallet_address = $1 AND refresh_token_hash = $2 AND refresh_expires_at > now()`,
      [walletAddress, currentHash, next.hash, next.expiresAt],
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
   * 회원 탈퇴(계정 비활성화): is_user를 FALSE로 두고 refresh 해시를 비운다.
   * 신청·배지 이력은 그대로 둔다. 사용 중이던 행이면 true.
   */
  async withdraw(walletAddress: LowercaseAddress): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE users SET is_user = FALSE, refresh_token_hash = NULL, refresh_expires_at = NULL
       WHERE wallet_address = $1 AND is_user = TRUE`,
      [walletAddress],
    );
    return rowCount === 1;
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

  /** 로그아웃·재사용 감지: 해시와 만료를 비운다. access 만료 뒤 접근이 회수된다. */
  async clearRefreshToken(walletAddress: LowercaseAddress): Promise<void> {
    await this.pool.query(
      `UPDATE users SET refresh_token_hash = NULL, refresh_expires_at = NULL
       WHERE wallet_address = $1`,
      [walletAddress],
    );
  }
}
