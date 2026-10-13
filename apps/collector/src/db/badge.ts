// `badge` 테이블 쿼리. 수집기가 쓰는 세 테이블 중 하나다.
// users·equipment·request는 읽지도 쓰지도 않는다.
import type { BadgeRow, BadgeStatusCode } from "@erbdi/shared";
import type { PoolClient } from "pg";

interface BadgeDbRow {
  id: string;
  request_id: string;
  equipment_id: string;
  borrower_address: string;
  status: BadgeStatusCode;
  issued_at: Date | null;
  received_at: Date | null;
  returned_at: Date | null;
  issuer_address: string | null;
}

function toBadgeRow(row: BadgeDbRow): BadgeRow {
  return {
    id: row.id,
    requestId: row.request_id,
    equipmentId: row.equipment_id,
    borrowerAddress: row.borrower_address,
    status: row.status,
    issuedAt: row.issued_at,
    receivedAt: row.received_at,
    returnedAt: row.returned_at,
    issuerAddress: row.issuer_address,
  };
}

/** 배지 1건을 읽는다. 없으면 null이다. */
export async function getBadge(
  client: PoolClient,
  badgeId: bigint,
): Promise<BadgeRow | null> {
  const { rows } = await client.query<BadgeDbRow>("SELECT * FROM badge WHERE id = $1", [
    badgeId.toString(),
  ]);
  const row = rows[0];
  return row === undefined ? null : toBadgeRow(row);
}

/** 발급 반영: 새 행을 만든다. 이미 있으면 예외(전환 검사가 먼저 막는다). */
export async function insertIssuedBadge(
  client: PoolClient,
  badge: {
    readonly badgeId: bigint;
    readonly requestId: bigint;
    readonly equipmentId: bigint;
    readonly borrowerAddress: string;
    readonly issuedAt: Date;
    readonly issuerAddress: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO badge
      (id, request_id, equipment_id, borrower_address, status, issued_at, issuer_address)
     VALUES ($1, $2, $3, $4, 'ISSUED', $5, $6)`,
    [
      badge.badgeId.toString(),
      badge.requestId.toString(),
      badge.equipmentId.toString(),
      badge.borrowerAddress,
      badge.issuedAt,
      badge.issuerAddress,
    ],
  );
}

/** 수령 반영: ISSUED 행을 RENTED로 바꾼다. */
export async function markBadgeReceived(
  client: PoolClient,
  badgeId: bigint,
  receivedAt: Date,
): Promise<void> {
  await client.query("UPDATE badge SET status = 'RENTED', received_at = $2 WHERE id = $1", [
    badgeId.toString(),
    receivedAt,
  ]);
}

/** 반납 반영: RENTED 행을 RETURNED로 바꾼다(행 유지). */
export async function markBadgeReturned(
  client: PoolClient,
  badgeId: bigint,
  returnedAt: Date,
): Promise<void> {
  await client.query("UPDATE badge SET status = 'RETURNED', returned_at = $2 WHERE id = $1", [
    badgeId.toString(),
    returnedAt,
  ]);
}

/**
 * 빈 시각·발급 주체 채우기. 전환 검사 실패·누락 발견 때 이벤트 값으로 빈 칸만 채운다.
 * 이미 값이 있으면 덮지 않는다.
 */
export async function fillBadgeGaps(
  client: PoolClient,
  badgeId: bigint,
  gaps: {
    readonly issuedAt?: Date;
    readonly receivedAt?: Date;
    readonly returnedAt?: Date;
    readonly issuerAddress?: string;
  },
): Promise<void> {
  await client.query(
    `UPDATE badge SET
       issued_at = COALESCE(issued_at, $2),
       received_at = COALESCE(received_at, $3),
       returned_at = COALESCE(returned_at, $4),
       issuer_address = COALESCE(issuer_address, $5)
     WHERE id = $1`,
    [
      badgeId.toString(),
      gaps.issuedAt ?? null,
      gaps.receivedAt ?? null,
      gaps.returnedAt ?? null,
      gaps.issuerAddress ?? null,
    ],
  );
}

/**
 * 상태 복구: 컨트랙트 조회값으로 체인 쪽 칸(신청·장비·대여자·상태)만 덮어쓴다.
 * 시각·발급 주체는 badge_event에서 온 값이므로 유지한다. 행이 없으면 만든다.
 */
export async function overwriteBadgeFromChain(
  client: PoolClient,
  badge: {
    readonly badgeId: bigint;
    readonly requestId: bigint;
    readonly equipmentId: bigint;
    readonly borrowerAddress: string;
    readonly status: BadgeStatusCode;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO badge (id, request_id, equipment_id, borrower_address, status)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET
       request_id = EXCLUDED.request_id,
       equipment_id = EXCLUDED.equipment_id,
       borrower_address = EXCLUDED.borrower_address,
       status = EXCLUDED.status`,
    [
      badge.badgeId.toString(),
      badge.requestId.toString(),
      badge.equipmentId.toString(),
      badge.borrowerAddress,
      badge.status,
    ],
  );
}

/** 유효 배지(ISSUED·RENTED) 목록. 정합성 확인의 상태 비교 대상이다(RETURNED는 비교하지 않는다). */
export async function listActiveBadges(client: PoolClient): Promise<BadgeRow[]> {
  const { rows } = await client.query<BadgeDbRow>(
    "SELECT * FROM badge WHERE status IN ('ISSUED', 'RENTED') ORDER BY id",
  );
  return rows.map(toBadgeRow);
}

/** 체인 초기화 때 비운다. reset.ts의 트랜잭션 안에서만 쓴다. */
export async function deleteAllBadges(client: PoolClient): Promise<void> {
  await client.query("DELETE FROM badge");
}
