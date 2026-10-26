// 정합성 확인·상태 복구·이력 재수집을 실제 DB·노드에서 확인한다.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { restoreBadgeFromChain } from "../src/apply/restore-state.ts";
import { createHttpChainClient, readBadgeView } from "../src/chain/client.ts";
import { getBadge } from "../src/db/badge.ts";
import { PendingQueue } from "../src/pipeline/queue.ts";
import { runConsistencyCheck } from "../src/sync/consistency.ts";
import { recoverToConfirmed } from "../src/sync/recovery.ts";
import { rescanHistory } from "../src/sync/rescan-history.ts";
import {
  type CollectorTestBed,
  closedLocalUrl,
  revertChain,
  sendIssue,
  sendReceive,
  sendReturn,
  setupCollectorBed,
  snapshotChain,
  teardownCollectorBed,
  uniqueIds,
} from "./support.ts";

describe("정합성 확인·복구 (PostgreSQL + Hardhat 노드)", () => {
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

  test("배지 상태가 컨트랙트와 다르면 정합성 확인으로 복구한다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    await recoverToConfirmed(bed.ctx);

    // RETURNED는 비교 대상이 아니므로 유효 상태(RENTED)로 틀어놓는다.
    const poolClient = await bed.pool.connect();
    try {
      await poolClient.query("UPDATE badge SET status = 'RENTED' WHERE id = $1", [
        issued.badgeId.toString(),
      ]);
    } finally {
      poolClient.release();
    }

    const outcome = await runConsistencyCheck(bed.ctx, new PendingQueue());
    expect(outcome.reset).toBe(false);
    expect(outcome.restoredBadges.map(String)).toContain(issued.badgeId.toString());

    const checkClient = await bed.pool.connect();
    try {
      const badge = await getBadge(checkClient, issued.badgeId);
      expect(badge?.status).toBe("ISSUED");
    } finally {
      checkClient.release();
    }
  });

  test("새 블록의 빠진 이벤트는 찾아 저장하고 복구한 뒤 재연결이 필요하다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    await sendReceive(bed, { badgeId: issued.badgeId });
    await recoverToConfirmed(bed.ctx);

    // 구독이 빠뜨린 것처럼 새 블록의 반납을 복구하지 않고 정합성 확인을 돌린다.
    await sendReturn(bed, { badgeId: issued.badgeId });

    const outcome = await runConsistencyCheck(bed.ctx, new PendingQueue());
    expect(outcome.reset).toBe(false);
    expect(outcome.foundEvents).toBe(1);
    expect(outcome.reconnectNeeded).toBe(true);

    const checkClient = await bed.pool.connect();
    try {
      const badge = await getBadge(checkClient, issued.badgeId);
      expect(badge?.status).toBe("RETURNED");
      expect(badge?.returnedAt).toBeInstanceOf(Date);
    } finally {
      checkClient.release();
    }
  });

  test("이력 재수집은 빠진 이벤트만 채우고 badge를 바꾸지 않는다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    await recoverToConfirmed(bed.ctx);

    const poolClient = await bed.pool.connect();
    try {
      await poolClient.query(
        "DELETE FROM badge_event WHERE badge_id = $1 AND event_type = 'ISSUED'",
        [issued.badgeId.toString()],
      );
      await poolClient.query("UPDATE badge SET issued_at = NULL WHERE id = $1", [
        issued.badgeId.toString(),
      ]);
      const before = await getBadge(poolClient, issued.badgeId);
      const latest = await bed.chain.publicClient.getBlockNumber();
      const added = await rescanHistory(bed.ctx, 0, Number(latest));
      expect(added.added).toBe(1);
      const after = await getBadge(poolClient, issued.badgeId);
      // badge는 유지한다(빈 시각도 채우지 않는다).
      expect(after).toEqual(before);
    } finally {
      poolClient.release();
    }
  });

  test("수동 상태 복구(배지 지정)가 컨트랙트 값으로 덮어쓴다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    await recoverToConfirmed(bed.ctx);

    const poolClient = await bed.pool.connect();
    try {
      await poolClient.query("UPDATE badge SET status = 'RENTED' WHERE id = $1", [
        issued.badgeId.toString(),
      ]);
    } finally {
      poolClient.release();
    }

    const result = await restoreBadgeFromChain(
      bed.pool,
      {
        readBadge: (badgeId) => readBadgeView(bed.ctx.http, bed.config.contractAddress, badgeId),
      },
      issued.badgeId,
      bed.runToken,
    );
    expect(result.restored).toBe(true);

    const checkClient = await bed.pool.connect();
    try {
      expect((await getBadge(checkClient, issued.badgeId))?.status).toBe("ISSUED");
    } finally {
      checkClient.release();
    }
  });

  test("체인에 없는 배지(BadgeNotFound 되돌림)는 복구하지 않고 사유를 남긴다", async () => {
    const result = await restoreBadgeFromChain(
      bed.pool,
      {
        readBadge: (badgeId) => readBadgeView(bed.ctx.http, bed.config.contractAddress, badgeId),
      },
      987_654_321n,
      bed.runToken,
    );
    expect(result).toEqual({ restored: false, reason: "체인에 배지가 없다" });
  });

  test("노드 요청이 실패하면 상태 복구는 배지 없음으로 넘기지 않고 던지며 badge를 바꾸지 않는다", async () => {
    const { requestId, equipmentId } = uniqueIds();
    const issued = await sendIssue(bed, { requestId, equipmentId });
    await recoverToConfirmed(bed.ctx);

    const poolClient = await bed.pool.connect();
    try {
      await poolClient.query("UPDATE badge SET status = 'RENTED' WHERE id = $1", [
        issued.badgeId.toString(),
      ]);
    } finally {
      poolClient.release();
    }

    // 아무도 듣지 않는 주소(연결 거부)로 조회한다.
    const downHttp = createHttpChainClient(await closedLocalUrl(), 1_000);

    await expect(
      restoreBadgeFromChain(
        bed.pool,
        {
          readBadge: (badgeId) => readBadgeView(downHttp, bed.config.contractAddress, badgeId),
        },
        issued.badgeId,
        bed.runToken,
      ),
    ).rejects.toThrow();

    const checkClient = await bed.pool.connect();
    try {
      expect((await getBadge(checkClient, issued.badgeId))?.status).toBe("RENTED");
    } finally {
      checkClient.release();
    }
  });
});
