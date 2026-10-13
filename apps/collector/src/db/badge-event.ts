// `badge_event` 테이블 쿼리. (tx_hash, log_index) 기본 키가 중복 이벤트를 막는다.
import type { BadgeEventRow, BadgeEventType } from "@erbdi/shared";
import type { PoolClient } from "pg";

interface BadgeEventDbRow {
  tx_hash: string;
  log_index: number;
  event_type: BadgeEventType;
  badge_id: string;
  signer_address: string;
  block_number: string;
  block_time: Date;
}

function toBadgeEventRow(row: BadgeEventDbRow): BadgeEventRow {
  return {
    txHash: row.tx_hash,
    logIndex: row.log_index,
    eventType: row.event_type,
    badgeId: row.badge_id,
    signerAddress: row.signer_address,
    blockNumber: Number(row.block_number),
    blockTime: row.block_time,
  };
}

/** 저장할 이벤트 1건. 주소·해시는 소문자로 바꾼 값이다. */
export interface BadgeEventInsert {
  readonly txHash: string;
  readonly logIndex: number;
  readonly eventType: BadgeEventType;
  readonly badgeId: bigint;
  readonly signerAddress: string;
  readonly blockNumber: number;
  readonly blockTime: Date;
}

/**
 * 이벤트 1행을 추가한다. 이미 있으면(false) 건너뛴다.
 * 건너뛴 이벤트는 badge·sync_state도 갱신하지 않는다.
 */
export async function insertBadgeEvent(
  client: PoolClient,
  event: BadgeEventInsert,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `INSERT INTO badge_event
      (tx_hash, log_index, event_type, badge_id, signer_address, block_number, block_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING`,
    [
      event.txHash,
      event.logIndex,
      event.eventType,
      event.badgeId.toString(),
      event.signerAddress,
      event.blockNumber,
      event.blockTime,
    ],
  );
  return (rowCount ?? 0) > 0;
}

/** 그 이벤트가 이미 있는지 확인한다(정합성 확인의 누락 판정용). */
export async function hasBadgeEvent(
  client: PoolClient,
  txHash: string,
  logIndex: number,
): Promise<boolean> {
  const { rowCount } = await client.query(
    "SELECT 1 FROM badge_event WHERE tx_hash = $1 AND log_index = $2",
    [txHash, logIndex],
  );
  return (rowCount ?? 0) > 0;
}

/** 배지 1건의 이력(오래된 순). 상태 복구의 시각·발급 주체 근거다. */
export async function listBadgeEventsForBadge(
  client: PoolClient,
  badgeId: bigint,
): Promise<BadgeEventRow[]> {
  const { rows } = await client.query<BadgeEventDbRow>(
    "SELECT * FROM badge_event WHERE badge_id = $1 ORDER BY block_number, log_index",
    [badgeId.toString()],
  );
  return rows.map(toBadgeEventRow);
}

/** 체인 초기화 때 비운다. badge보다 먼저 비운다(같은 해시 재사용 시 고유 제약 겹침 방지). */
export async function deleteAllBadgeEvents(client: PoolClient): Promise<void> {
  await client.query("DELETE FROM badge_event");
}
