// request 테이블의 SQL(DB 테이블 목록 3.3). 이 테이블을 쓰는 SQL은 여기에만 둔다.
// 상태 컬럼이 없다. 상태는 request_id로 badge(읽기만)를 붙여 계산한다(배지 없음 = 신청).
// 반려·취소는 없다(원문에 없는 기능).
// 사람당 같은 장비에 진행 중인 신청은 1건이다(사용자 결정 2026-10-27). 진행 중 = 배지 없음(신청)·ISSUED·RENTED.
import type { BadgeStatusCode, LowercaseAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseError, type Pool, type PoolClient } from "pg";
import type { PageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { availableSql } from "../equipment/availability.ts";
import { PG_POOL } from "../infra/db/db.module.ts";

export interface RentalRequest {
  /** 신청 식별자(BIGINT). 온체인에 기록하는 값이라 10진수 문자열로 다룬다 */
  readonly id: string;
  readonly equipmentId: string;
  readonly equipmentName: string;
  readonly reason: string;
  /** 신청자 */
  readonly requester: {
    readonly id: string;
    readonly name: string;
    readonly department: string;
    readonly contact: string;
    readonly walletAddress: LowercaseAddress;
  };
  /** 배지 사본의 상태. 배지가 없으면 null(= 신청 상태) */
  readonly badgeStatus: BadgeStatusCode | null;
}

export interface NewRentalRequest {
  readonly userId: string;
  readonly equipmentId: string;
  readonly reason: string;
}

export interface RentalRequestSearch extends PageWindow {
  /** 이 사용자의 신청만. 없으면 전체(관리자) */
  readonly userId?: string;
  /** 신청자 부서(users.department)가 이 값과 정확히 같은 신청만. 없으면 전체 */
  readonly department?: string;
  /** 배지 상태로 거름. null은 배지 없음(신청 상태), 넣지 않으면 전체 */
  readonly badgeStatus?: BadgeStatusCode | null;
}

interface RentalRequestRow {
  id: string;
  equipmentId: string;
  equipmentName: string;
  reason: string;
  userId: string;
  userName: string;
  department: string;
  contact: string;
  walletAddress: LowercaseAddress;
  badgeStatus: BadgeStatusCode | null;
}

/** PostgreSQL foreign_key_violation */
const FOREIGN_KEY_VIOLATION = "23503";

// 신청 1건에 배지는 1개다(컨트랙트가 강제). 사본에는 고유 제약이 없어 가장 최근 배지 1개만 붙인다.
const FROM = `
  FROM request r
  JOIN users u ON u.id = r.user_id
  JOIN equipment e ON e.id = r.equipment_id
  LEFT JOIN LATERAL (
    SELECT bg.status FROM badge bg WHERE bg.request_id = r.id ORDER BY bg.id DESC LIMIT 1
  ) b ON true`;

// $1 사용자, $2 장비. 신청별 최신 배지 1개로 상태를 본다(FROM과 같은 방식).
// 배지가 없거나(신청) ISSUED·RENTED면 진행 중이다. RETURNED면 다시 신청할 수 있다.
const IN_PROGRESS_SQL = `
  SELECT EXISTS (
    SELECT 1 FROM request r
    LEFT JOIN LATERAL (
      SELECT bg.status FROM badge bg WHERE bg.request_id = r.id ORDER BY bg.id DESC LIMIT 1
    ) b ON true
    WHERE r.user_id = $1 AND r.equipment_id = $2
      AND (b.status IS NULL OR b.status IN ('ISSUED', 'RENTED'))
  ) AS "inProgress"`;

// 같은 사용자·장비의 신청 생성을 한 줄로 세운다. 키는 사용자·장비로 만든 64비트 해시다.
// 해시가 겹치면 다른 쌍도 잠시 기다릴 뿐 판정은 바뀌지 않는다. 트랜잭션이 끝나면 풀린다.
const LOCK_SQL =
  "SELECT pg_advisory_xact_lock(hashtextextended('request:' || $1::text || ':' || $2::text, 0))";

async function inProgress(
  db: Pick<Pool | PoolClient, "query">,
  userId: string,
  equipmentId: string,
): Promise<boolean> {
  const { rows } = await db.query<{ inProgress: boolean }>(IN_PROGRESS_SQL, [userId, equipmentId]);
  return rows[0]?.inProgress ?? false;
}

const SELECT = `
  SELECT r.id::text AS id, r.equipment_id::text AS "equipmentId", e.name AS "equipmentName",
         r.reason, u.id AS "userId", u.name AS "userName", u.department, u.contact,
         u.wallet_address AS "walletAddress", b.status AS "badgeStatus"
  ${FROM}`;

// $1 사용자(없으면 전체), $2 거름 방식: ALL / NONE(배지 없음) / 배지 상태 코드,
// $3 신청자 부서(없으면 전체). 부서는 매개변수로 넘겨 글자 그대로 같은지만 본다(LIKE 아님).
const WHERE = `
  WHERE ($1::uuid IS NULL OR r.user_id = $1)
    AND ($2 = 'ALL' OR ($2 = 'NONE' AND b.status IS NULL) OR b.status::text = $2)
    AND ($3::text IS NULL OR u.department = $3)`;

function toRentalRequest(row: RentalRequestRow): RentalRequest {
  return {
    id: row.id,
    equipmentId: row.equipmentId,
    equipmentName: row.equipmentName,
    reason: row.reason,
    requester: {
      id: row.userId,
      name: row.userName,
      department: row.department,
      contact: row.contact,
      walletAddress: row.walletAddress,
    },
    badgeStatus: row.badgeStatus,
  };
}

@Injectable()
export class RequestsRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  /**
   * 신청을 만들고 식별자를 돌려준다. 장비(또는 사용자)가 없으면 null.
   * 같은 사용자·장비에 진행 중인 신청이 있으면 request-in-progress(409)다.
   * 판정과 INSERT를 한 트랜잭션에서 사용자·장비 advisory lock으로 감싸 동시 요청도 하나만 만든다.
   */
  async create(request: NewRentalRequest): Promise<string | null> {
    const client = await this.pool.connect();
    // ROLLBACK이 실패하면 연결 상태를 알 수 없으므로 release에 오류를 넘겨 풀에서 버린다.
    let broken: Error | undefined;
    try {
      await client.query("BEGIN");
      await client.query(LOCK_SQL, [request.userId, request.equipmentId]);
      if (await inProgress(client, request.userId, request.equipmentId)) {
        throw new ProblemException("request-in-progress");
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO request (user_id, equipment_id, reason) VALUES ($1, $2, $3)
         RETURNING id::text AS id`,
        [request.userId, request.equipmentId, request.reason],
      );
      await client.query("COMMIT");
      return rows[0]?.id ?? null;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
      }
      if (error instanceof DatabaseError && error.code === FOREIGN_KEY_VIOLATION) {
        return null;
      }
      throw error;
    } finally {
      if (broken === undefined) {
        client.release();
      } else {
        client.release(broken);
      }
    }
  }

  /**
   * 같은 사용자·장비에 진행 중인 신청(배지 없음·ISSUED·RENTED)이 있는지. 잠그지 않는 사전 검사다.
   * 최종 판정은 create가 잠금 안에서 다시 한다.
   */
  hasRequestInProgress(userId: string, equipmentId: string): Promise<boolean> {
    return inProgress(this.pool, userId, equipmentId);
  }

  /**
   * 장비가 대여 가능한지(유효 배지 사본이 없는지). 장비가 없으면 null.
   * 장비 목록의 대여 가능 표시와 같은 판정이다(equipment/availability.ts).
   */
  async isEquipmentAvailable(equipmentId: string): Promise<boolean | null> {
    const { rows } = await this.pool.query<{ available: boolean }>(
      `SELECT ${availableSql("e.id")} AS available FROM equipment e WHERE e.id = $1`,
      [equipmentId],
    );
    return rows[0]?.available ?? null;
  }

  /** 장비가 사용 중지인지(equipment.suspended_at이 있는지). 장비가 없으면 null. */
  async isEquipmentSuspended(equipmentId: string): Promise<boolean | null> {
    const { rows } = await this.pool.query<{ suspended: boolean }>(
      "SELECT suspended_at IS NOT NULL AS suspended FROM equipment WHERE id = $1",
      [equipmentId],
    );
    return rows[0]?.suspended ?? null;
  }

  async findById(id: string): Promise<RentalRequest | null> {
    const { rows } = await this.pool.query<RentalRequestRow>(`${SELECT} WHERE r.id = $1`, [id]);
    const row = rows[0];
    return row === undefined ? null : toRentalRequest(row);
  }

  /** 신청 목록. 상태는 배지 사본으로 계산한다. 최근 신청이 먼저다. */
  async search(search: RentalRequestSearch): Promise<{ items: RentalRequest[]; total: number }> {
    const userId = search.userId ?? null;
    const filter = search.badgeStatus === undefined ? "ALL" : (search.badgeStatus ?? "NONE");
    const department = search.department ?? null;
    const [items, count] = await Promise.all([
      this.pool.query<RentalRequestRow>(
        `${SELECT} ${WHERE} ORDER BY r.id DESC LIMIT $4 OFFSET $5`,
        [userId, filter, department, search.limit, search.offset],
      ),
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total ${FROM} ${WHERE}`, [
        userId,
        filter,
        department,
      ]),
    ]);
    return { items: items.rows.map(toRentalRequest), total: count.rows[0]?.total ?? 0 };
  }
}
