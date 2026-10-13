// 발급·수령·반납 반영과 확인 완료 블록 이동을 실제 DB·노드에서 확인한다.
// 전제: npm run db:migrate, npm run node (배포까지 마친 상태).
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getBadge } from "../src/db/badge.ts";
import { getSyncState } from "../src/db/sync-state.ts";
import { recoverRange, recoverToConfirmed } from "../src/sync/recovery.ts";
import {
  type CollectorTestBed,
  revertChain,
  sendIssue,
  sendReceive,
  sendReturn,
  sendRevertingIssue,
  setupCollectorBed,
  snapshotChain,
  teardownCollectorBed,
  uniqueIds,
} from "./support.ts";

describe("수집기 반영 흐름 (PostgreSQL + Hardhat 노드)", () => {
  let bed: CollectorTestBed;
  let snapshotId: string;

  beforeAll(async () => {
    snapshotId = await snapshotChain();
    bed = await setupCollectorBed();
    // 이전 히스토리를 먼저 반영해 이 파일의 시험만 센다.
    await recoverToConfirmed(bed.ctx);
  });

  afterAll(async () => {
    await teardownCollectorBed(bed);
    await revertChain(snapshotId);
  });

  test("발급·수령·반납이 badge·badge_event에 반영된다(주소·해시 소문자)", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    const received = await sendReceive(bed, { badgeId: issued.badgeId });
    const returned = await sendReturn(bed, { badgeId: issued.badgeId });
    void received;
    void returned;

    const recovered = await recoverToConfirmed(bed.ctx);
    expect(recovered.applied).toBe(3);

    const poolClient = await bed.pool.connect();
    try {
      const badge = await getBadge(poolClient, issued.badgeId);
      expect(badge?.status).toBe("RETURNED");
      expect(badge?.requestId).toBe(requestId.toString());
      expect(badge?.equipmentId).toBe(equipmentId.toString());
      expect(badge?.borrowerAddress).toMatch(/^0x[0-9a-f]{40}$/);
      expect(badge?.issuerAddress).toMatch(/^0x[0-9a-f]{40}$/);
      expect(badge?.issuedAt).toBeInstanceOf(Date);
      expect(badge?.receivedAt).toBeInstanceOf(Date);
      expect(badge?.returnedAt).toBeInstanceOf(Date);

      const { rows } = await poolClient.query<{
        event_type: string;
        tx_hash: string;
        signer_address: string;
      }>(
        "SELECT event_type, tx_hash, signer_address FROM badge_event WHERE badge_id = $1 ORDER BY block_number, log_index",
        [issued.badgeId.toString()],
      );
      expect(rows.map((row) => row.event_type)).toEqual(["ISSUED", "RECEIVED", "RETURNED"]);
      for (const row of rows) {
        expect(row.tx_hash).toMatch(/^0x[0-9a-f]{64}$/);
        expect(row.signer_address).toMatch(/^0x[0-9a-f]{40}$/);
      }
    } finally {
      poolClient.release();
    }
  });

  test("같은 범위를 다시 읽으면 건너뛴다", async () => {
    // 앞 시험이 복구한 범위를 그대로 다시 읽는다(새 블록 없음).
    const stateClient = await bed.pool.connect();
    let fromBlock = 0;
    let toBlock = 0;
    try {
      const state = await getSyncState(stateClient);
      toBlock = state?.checkedBlockNumber ?? 0;
      fromBlock = toBlock - 2;
    } finally {
      stateClient.release();
    }
    const again = await recoverRange(bed.ctx, fromBlock, toBlock);
    expect(again.applied).toBe(0);
    expect(again.skipped).toBe(3);
  });

  test("정합성 확인 뒤 확인 완료 블록이 끝 블록으로 이동한다", async () => {
    const poolClient = await bed.pool.connect();
    try {
      const state = await getSyncState(poolClient);
      const latest = await bed.chain.publicClient.getBlockNumber();
      expect(state?.checkedBlockNumber).toBe(Number(latest));
      expect(state?.checkedBlockHash).toMatch(/^0x[0-9a-f]{64}$/);
    } finally {
      poolClient.release();
    }
  });

  test("실패한 트랜잭션은 badge·badge_event를 바꾸지 않는다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    await sendIssue(bed, { requestId, equipmentId });
    await recoverToConfirmed(bed.ctx);
    const poolClient = await bed.pool.connect();
    const before = await poolClient.query("SELECT count(*) AS count FROM badge_event");
    poolClient.release();

    // 같은 신청 재발급은 되돌려진다. Hardhat은 전송 단계에서 거부한다(확인 필요).
    const { rejectedAtSend } = await sendRevertingIssue(bed, {
      requestId,
      equipmentId: equipmentId + 1n,
    });
    expect(rejectedAtSend).toBe(true);
    const recovered = await recoverToConfirmed(bed.ctx);
    expect(recovered.applied).toBe(0);

    const afterClient = await bed.pool.connect();
    try {
      const after = await afterClient.query("SELECT count(*) AS count FROM badge_event");
      expect(Number(after.rows[0]?.count)).toBe(Number(before.rows[0]?.count));
    } finally {
      afterClient.release();
    }
  });
});
