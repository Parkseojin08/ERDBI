// 실행 잠금·초기화 감지·비움을 실제 DB·노드에서 확인한다.
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { recoverRange, recoverToConfirmed } from "../src/sync/recovery.ts";
import { beginRun, checkAndResetIfNeeded } from "../src/sync/startup.ts";
import {
  type CollectorTestBed,
  revertChain,
  sendIssue,
  setupCollectorBed,
  snapshotChain,
  teardownCollectorBed,
  uniqueIds,
} from "./support.ts";

describe("잠금·초기화 감지 (PostgreSQL + Hardhat 노드)", () => {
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

  test("두 번째 수집기는 잠금 실패로 시작하지 못한다", async () => {
    const second = new Client({ connectionString: bed.config.databaseUrl });
    await second.connect();
    try {
      expect(await beginRun(second, bed.config)).toEqual({ locked: false });
    } finally {
      await second.end();
    }
  });

  test("수집기가 중간에 멈춰도 확인 완료 블록부터 다시 읽는다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    await sendIssue(bed, { requestId, equipmentId });
    // 멈춘 수집기 대신: 복구 없이 끝낸 뒤 다시 복구해도 같은 결과가 난다.
    const first = await recoverToConfirmed(bed.ctx);
    expect(first.applied).toBeGreaterThanOrEqual(1);
    // 같은 범위를 그대로 다시 읽으면 모두 건너뛴다.
    const second = await recoverRange(bed.ctx, first.fromBlock, first.toBlock);
    expect(second.applied).toBe(0);
    expect(second.skipped).toBe(first.applied);
  });

  test("저장한 해시를 바꾸면 초기화를 감지하고 수집기 데이터만 비운다", async () => {
    const poolClient = await bed.pool.connect();
    const fakeHash = `0x${"cc".repeat(32)}`;
    try {
      await poolClient.query(
        "UPDATE sync_state SET checked_block_hash = $1, last_applied_block_hash = $1 WHERE id = 1",
        [fakeHash],
      );
    } finally {
      poolClient.release();
    }
    const usersBefore = await bed.pool.query("SELECT count(*) AS count FROM users");

    const result = await checkAndResetIfNeeded(bed.ctx);
    expect(result.reset).toBe(true);
    expect(result.reason).not.toBeNull();

    const checkClient = await bed.pool.connect();
    try {
      const badge = await checkClient.query("SELECT count(*) AS count FROM badge");
      const events = await checkClient.query("SELECT count(*) AS count FROM badge_event");
      expect(Number(badge.rows[0]?.count)).toBe(0);
      expect(Number(events.rows[0]?.count)).toBe(0);
      const { rows } = await checkClient.query<{
        checked_block_number: string | null;
        last_applied_block_number: string | null;
      }>("SELECT checked_block_number, last_applied_block_number FROM sync_state WHERE id = 1");
      expect(rows[0]?.checked_block_number).toBeNull();
      expect(rows[0]?.last_applied_block_number).toBeNull();
    } finally {
      checkClient.release();
    }
    // users·equipment·request는 유지한다.
    const usersAfter = await bed.pool.query("SELECT count(*) AS count FROM users");
    expect(Number(usersAfter.rows[0]?.count)).toBe(Number(usersBefore.rows[0]?.count));
    expect(Number(usersAfter.rows[0]?.count)).toBeGreaterThan(0);
  });

  test("비운 뒤 0번 블록부터 다시 읽는다", async () => {
    const recovered = await recoverToConfirmed(bed.ctx);
    expect(recovered.applied).toBeGreaterThan(0);
    const poolClient = await bed.pool.connect();
    try {
      const badge = await poolClient.query("SELECT count(*) AS count FROM badge");
      expect(Number(badge.rows[0]?.count)).toBeGreaterThan(0);
    } finally {
      poolClient.release();
    }
  });
});
