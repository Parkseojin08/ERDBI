// 체인 초기화 때 비우는 범위(수집기 문서 7.1).
// badge_event 비움, badge 비움, sync_state는 새 체인 기준으로 초기화한다.
// 한 DB 트랜잭션이고 토큰 확인(첫 문장)을 한다.
// 수집기가 비우지 않는 것: users, equipment, request, R2 사진, API nonce·JWT·refresh 해시.
import type { Pool } from "pg";
import { deleteAllBadges } from "../db/badge.ts";
import { deleteAllBadgeEvents } from "../db/badge-event.ts";
import { assertRunToken, resetSyncState } from "../db/sync-state.ts";

/** 수집기 데이터만 비우고 새 체인 기준으로 초기화한다. */
export async function resetCollectorData(
  pool: Pool,
  runToken: string,
  initial: { readonly chainId: number; readonly contractAddress: string },
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertRunToken(client, runToken);
    // 새 체인에서 같은 입력의 트랜잭션이 같은 해시가 될 수 있어
    // (tx_hash, log_index) 고유 제약이 이전 체인과 겹칠 수 있으므로 event를 먼저 비운다.
    await deleteAllBadgeEvents(client);
    await deleteAllBadges(client);
    await resetSyncState(client, initial);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
