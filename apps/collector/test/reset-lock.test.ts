// 실행 잠금·초기화 감지·비움을 실제 DB·노드에서 확인한다.
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { assertRunToken, RunTokenMismatchError } from "../src/db/sync-state.ts";
import { recoverRange, recoverToConfirmed } from "../src/sync/recovery.ts";
import { beginRun, checkAndResetIfNeeded } from "../src/sync/startup.ts";
import {
  type CollectorTestBed,
  hardhatAddress,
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

  test("실행 중 sync_state 행이 지워지면 재획득 때 새 토큰으로 다시 만들고 그 토큰으로 쓴다", async () => {
    const before = bed.runToken;
    await bed.pool.query("DELETE FROM sync_state");
    // 행이 없으면 이전 토큰 확인은 0행이다(잠금 끊김으로 처리하는 계기).
    const stale = await bed.pool.connect();
    try {
      await stale.query("BEGIN");
      await expect(assertRunToken(stale, before)).rejects.toBeInstanceOf(RunTokenMismatchError);
      await stale.query("ROLLBACK");
    } finally {
      stale.release();
    }

    // 6.4의 2: 같은 잠금 연결로 다시 얻는다(세션 잠금이라 같은 연결은 다시 얻는다).
    const begun = await beginRun(bed.lockClient, bed.config);
    if (!begun.locked) {
      throw new Error("잠금 재획득 실패");
    }
    expect(begun.createdRow).toBe(true);
    expect(begun.runToken).not.toBe(before);
    // 이 묶음의 다음 시험이 새 토큰으로 쓰게 바꾼다.
    (bed as { runToken: string }).runToken = begun.runToken;

    const check = await bed.pool.connect();
    try {
      const { rows } = await check.query<{
        run_token: string;
        chain_id: string;
        contract_address: string;
        checked_block_number: string | null;
      }>("SELECT run_token, chain_id, contract_address, checked_block_number FROM sync_state");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.run_token).toBe(begun.runToken);
      expect(Number(rows[0]?.chain_id)).toBe(bed.config.chainId);
      expect(rows[0]?.contract_address).toBe(bed.config.contractAddress);
      expect(rows[0]?.checked_block_number).toBeNull();
      await check.query("BEGIN");
      await assertRunToken(check, begun.runToken);
      await check.query("ROLLBACK");
    } finally {
      check.release();
    }
    // 0번 블록부터 다시 읽는다.
    const recovered = await recoverToConfirmed(bed.ctx);
    expect(recovered.fromBlock).toBe(0);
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
    // 시험용 users 행(Hardhat 1·3번이 아닌 5번 계정). 비운 뒤에도 남아 있어야 한다.
    const keeperAddress = hardhatAddress(5);
    const setupClient = await bed.pool.connect();
    try {
      await setupClient.query(
        `INSERT INTO users (name, department, contact, wallet_address)
         VALUES ('초기화 확인용', '시험', '010-0000-0000', $1)
         ON CONFLICT DO NOTHING`,
        [keeperAddress],
      );
    } finally {
      setupClient.release();
    }
    try {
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
        // users·equipment·request는 비우지 않는다(시험용 행이 남아 있다).
        const keeper = await checkClient.query(
          "SELECT count(*) AS count FROM users WHERE wallet_address = $1",
          [keeperAddress],
        );
        expect(Number(keeper.rows[0]?.count)).toBe(1);
      } finally {
        checkClient.release();
      }
    } finally {
      // 시험용 행만 지운다.
      await bed.pool.query("DELETE FROM users WHERE wallet_address = $1", [keeperAddress]);
    }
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
