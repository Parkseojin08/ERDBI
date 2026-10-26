// 상태 복구. 전환 검사 실패·누락 발견·유효 배지 불일치·수동(배지 지정) 때
// 배지 1건의 badge를 컨트랙트 조회값으로 덮어쓴다. 행이 없으면 생성한다.
// 시각·발급 주체는 badge_event에서 가져오고 badge_event는 유지한다.
// 이력 재수집과는 섞지 않는다(오래된 이벤트가 현재 상태를 되돌리면 안 된다).
import { type BadgeStatusCode, badgeStatusCodeFromContract } from "@erbdi/shared";
import type { Pool } from "pg";
import { fillBadgeGaps, overwriteBadgeFromChain } from "../db/badge.ts";
import { listBadgeEventsForBadge } from "../db/badge-event.ts";
import { assertRunToken } from "../db/sync-state.ts";

/**
 * 컨트랙트 조회. 없는 배지(BadgeNotFound 되돌림)만 null이다.
 * 시간 초과·연결 실패는 던지고 DB를 쓰지 않는다(호출 경로가 재연결한다).
 */
export interface RestoreChainReader {
  readBadge(badgeId: bigint): Promise<{
    readonly requestId: bigint;
    readonly equipmentId: bigint;
    readonly renter: string;
    readonly status: number;
  } | null>;
}

export type RestoreOutcome =
  | { readonly restored: true }
  | { readonly restored: false; readonly reason: string };

/**
 * 배지 1건을 복구한다. 컨트랙트 조회는 DB 트랜잭션 전에 한다.
 * 체인에 배지가 없으면 그대로 둔다.
 */
export async function restoreBadgeFromChain(
  pool: Pool,
  reader: RestoreChainReader,
  badgeId: bigint,
  runToken: string,
): Promise<RestoreOutcome> {
  const view = await reader.readBadge(badgeId);
  if (view === null) {
    return { restored: false, reason: "체인에 배지가 없다" };
  }
  const status: BadgeStatusCode | null = badgeStatusCodeFromContract(view.status);
  if (status === null) {
    return { restored: false, reason: `체인 상태 값이 범위를 벗어났다: ${view.status}` };
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
    await overwriteBadgeFromChain(client, {
      badgeId,
      requestId: view.requestId,
      equipmentId: view.equipmentId,
      borrowerAddress: view.renter,
      status,
    });
    const events = await listBadgeEventsForBadge(client, badgeId);
    let issuedAt: Date | undefined;
    let issuerAddress: string | undefined;
    let receivedAt: Date | undefined;
    let returnedAt: Date | undefined;
    for (const event of events) {
      switch (event.eventType) {
        case "ISSUED":
          issuedAt ??= event.blockTime;
          issuerAddress ??= event.signerAddress;
          break;
        case "RECEIVED":
          receivedAt ??= event.blockTime;
          break;
        case "RETURNED":
          returnedAt ??= event.blockTime;
          break;
      }
    }
    await fillBadgeGaps(client, badgeId, {
      issuedAt,
      receivedAt,
      returnedAt,
      issuerAddress,
    });
    await client.query("COMMIT");
    return { restored: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
