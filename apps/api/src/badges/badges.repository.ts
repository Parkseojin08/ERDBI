// badge·badge_event·sync_state 테이블의 읽기 전용 SQL.
// API는 이 테이블에 쓰지 않는다(INSERT·UPDATE·DELETE·TRUNCATE 금지). 수집기가 쓴다.
import type { BadgeEventRow, BadgeRow, LowercaseAddress, SyncStateRow } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";
import type { PageWindow } from "../common/pagination.ts";
import { PG_POOL } from "../infra/db/db.module.ts";

const BADGE_COLUMNS = `id::text AS id, request_id::text AS "requestId",
  equipment_id::text AS "equipmentId", borrower_address AS "borrowerAddress", status,
  issued_at AS "issuedAt", received_at AS "receivedAt", returned_at AS "returnedAt",
  issuer_address AS "issuerAddress"`;

const EVENT_COLUMNS = `tx_hash AS "txHash", log_index AS "logIndex",
  event_type AS "eventType", badge_id::text AS "badgeId", signer_address AS "signerAddress",
  block_number::int AS "blockNumber", block_time AS "blockTime"`;

const EVENT_ORDER = `ORDER BY e.block_number, e.tx_hash, e.log_index`;

export interface BadgeEventSearch extends PageWindow {
  /** 이 장비의 배지 이력 */
  readonly equipmentId: string;
  /** 이 대여자의 배지만. 없으면 전체(관리자) */
  readonly borrowerAddress?: LowercaseAddress;
}

export interface EquipmentStats {
  readonly equipmentId: string;
  readonly equipmentName: string;
  /** 그 장비의 배지 수 */
  readonly issuedCount: number;
  /** 대여 중(RENTED) 배지가 있으면 true */
  readonly rented: boolean;
}

export interface RequestStatusCounts {
  REQUESTED: number;
  ISSUED: number;
  RENTED: number;
  RETURNED: number;
}

@Injectable()
export class BadgesRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  async findBadgeById(id: string): Promise<BadgeRow | null> {
    const { rows } = await this.pool.query<BadgeRow>(
      `SELECT ${BADGE_COLUMNS} FROM badge WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * 신청의 배지 사본. 고유 제약이 없어 가장 최근 배지 1개만 본다
   * (신청 목록의 계산과 같은 규칙).
   */
  async findBadgeByRequestId(requestId: string): Promise<BadgeRow | null> {
    const { rows } = await this.pool.query<BadgeRow>(
      `SELECT ${BADGE_COLUMNS} FROM badge WHERE request_id = $1 ORDER BY id DESC LIMIT 1`,
      [requestId],
    );
    return rows[0] ?? null;
  }

  /**
   * 장비의 유효 배지 사본(수령 전 승인·대여 중). 없으면 null이다.
   * 고유 제약이 없어 가장 최근 배지 1개만 본다.
   */
  async findEffectiveBadgeByEquipment(equipmentId: string): Promise<BadgeRow | null> {
    const { rows } = await this.pool.query<BadgeRow>(
      `SELECT ${BADGE_COLUMNS} FROM badge
       WHERE equipment_id = $1 AND status IN ('ISSUED', 'RENTED')
       ORDER BY id DESC LIMIT 1`,
      [equipmentId],
    );
    return rows[0] ?? null;
  }

  /** 배지 1개의 이력. 블록·로그 순서대로. 반영 대기 중인 전환은 아직 없다. */
  async findEventsByBadgeId(badgeId: string): Promise<BadgeEventRow[]> {
    const { rows } = await this.pool.query<BadgeEventRow>(
      `SELECT ${EVENT_COLUMNS} FROM badge_event e WHERE e.badge_id = $1 ${EVENT_ORDER}`,
      [badgeId],
    );
    return rows;
  }

  /**
   * 장비별 배지 이력. 대여자는 본인 배지만 본다.
   * 배지 행이 없는 이벤트는 세지 않는다(수집기가 둘을 함께 쓴다).
   */
  async findEventsPage(
    search: BadgeEventSearch,
  ): Promise<{ items: BadgeEventRow[]; total: number }> {
    const borrower = search.borrowerAddress ?? null;
    const where = `b.equipment_id = $1 AND ($2::varchar IS NULL OR b.borrower_address = $2)`;
    const [items, count] = await Promise.all([
      this.pool.query<BadgeEventRow>(
        `SELECT ${EVENT_COLUMNS} FROM badge_event e JOIN badge b ON b.id = e.badge_id
         WHERE ${where} ${EVENT_ORDER} LIMIT $3 OFFSET $4`,
        [search.equipmentId, borrower, search.limit, search.offset],
      ),
      this.pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM badge_event e JOIN badge b ON b.id = e.badge_id
         WHERE ${where}`,
        [search.equipmentId, borrower],
      ),
    ]);
    return { items: items.rows, total: count.rows[0]?.total ?? 0 };
  }

  /** 그 해시의 이벤트가 하나라도 수집됐는지(트랜잭션 판정의 반영됨 조건). */
  async hasTxHash(txHash: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM badge_event WHERE tx_hash = $1) AS found`,
      [txHash],
    );
    return rows[0]?.found ?? false;
  }

  /** 그 (해시, 로그 순서) 이벤트가 수집됐는지(반영 대기 판단). */
  async hasEventLog(txHash: string, logIndex: number): Promise<boolean> {
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM badge_event WHERE tx_hash = $1 AND log_index = $2) AS found`,
      [txHash, logIndex],
    );
    return rows[0]?.found ?? false;
  }

  /** 수집기의 동기화 위치(1행). 수집기가 한 번도 돌지 않았으면 null이다. */
  async getSyncState(): Promise<SyncStateRow | null> {
    const { rows } = await this.pool.query<SyncStateRow>(
      `SELECT chain_id::int AS "chainId", contract_address AS "contractAddress",
        checked_block_number::int AS "checkedBlockNumber", checked_block_hash AS "checkedBlockHash",
        last_applied_block_number::int AS "lastAppliedBlockNumber",
        last_applied_block_hash AS "lastAppliedBlockHash", run_token AS "runToken"
       FROM sync_state WHERE id = 1`,
      [],
    );
    return rows[0] ?? null;
  }

  /**
   * 장비별 발급 건수·현재 대여 여부(통계). 배지가 없는 장비도 나온다.
   * 요청 때 집계한다(통계 테이블은 없다). 최근 등록한 장비가 먼저다.
   */
  async equipmentStats(): Promise<EquipmentStats[]> {
    const { rows } = await this.pool.query<EquipmentStats>(
      `SELECT e.id::text AS "equipmentId", e.name AS "equipmentName",
        count(b.id)::int AS "issuedCount",
        COALESCE(bool_or(b.status = 'RENTED'), false) AS rented
       FROM equipment e LEFT JOIN badge b ON b.equipment_id = e.id
       GROUP BY e.id ORDER BY e.id DESC`,
      [],
    );
    return rows;
  }

  /**
   * 상태별 신청 건수(통계). 신청 목록의 계산과 같다(배지 없음 = 신청).
   * 배지 사본 기준으로 센다.
   */
  async requestStatusCounts(): Promise<RequestStatusCounts> {
    const { rows } = await this.pool.query<{ status: string | null; total: number }>(
      `SELECT b.status, count(*)::int AS total
       FROM request r LEFT JOIN LATERAL (
         SELECT bg.status FROM badge bg WHERE bg.request_id = r.id ORDER BY bg.id DESC LIMIT 1
       ) b ON true
       GROUP BY b.status`,
      [],
    );
    const counts: RequestStatusCounts = { REQUESTED: 0, ISSUED: 0, RENTED: 0, RETURNED: 0 };
    for (const row of rows) {
      if (row.status === null) {
        counts.REQUESTED = row.total;
      } else if (row.status === "ISSUED" || row.status === "RENTED" || row.status === "RETURNED") {
        counts[row.status] = row.total;
      }
    }
    return counts;
  }
}
