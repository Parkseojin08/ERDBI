// 블록 되돌림(evm_revert) 감지를 실제 DB·노드에서 확인한다.
// 연결 유지 중 되돌림은 알림도 끊김도 없으므로 정합성 확인의 해시 비교로만 감지한다.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { recoverToConfirmed } from "../src/sync/recovery.ts";
import { checkAndResetIfNeeded } from "../src/sync/startup.ts";
import {
  type CollectorTestBed,
  revertChain,
  sendIssue,
  setupCollectorBed,
  snapshotChain,
  teardownCollectorBed,
  uniqueIds,
} from "./support.ts";

describe("블록 되돌림 감지 (PostgreSQL + Hardhat 노드)", () => {
  let bed: CollectorTestBed;
  let snapshotId: string;

  beforeAll(async () => {
    snapshotId = await snapshotChain();
    bed = await setupCollectorBed();
  });

  afterAll(async () => {
    await teardownCollectorBed(bed);
    await revertChain(snapshotId);
  });

  test("되돌린 체인을 해시 비교로 감지하고 수집기 데이터만 비운다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    await sendIssue(bed, { requestId, equipmentId });
    const recovered = await recoverToConfirmed(bed.ctx);
    expect(recovered.applied).toBeGreaterThanOrEqual(1);

    // 체인을 시험 시작 시점으로 되돌린다(노드 재시작과 같은 효과).
    await revertChain(snapshotId);
    // afterAll에서 되돌릴 스냅샷을 현재 상태에서 다시 찍는다.
    snapshotId = await snapshotChain();

    const result = await checkAndResetIfNeeded(bed.ctx);
    expect(result.reset).toBe(true);
    expect(result.reason).not.toBeNull();

    const poolClient = await bed.pool.connect();
    try {
      const badge = await poolClient.query("SELECT count(*) AS count FROM badge");
      const events = await poolClient.query("SELECT count(*) AS count FROM badge_event");
      expect(Number(badge.rows[0]?.count)).toBe(0);
      expect(Number(events.rows[0]?.count)).toBe(0);
    } finally {
      poolClient.release();
    }
  });
});
