// 실시간 구독 반영을 실제 노드에서 확인한다.
// 구독 시작을 복구보다 먼저 해야 사이에 생긴 이벤트가 빠지지 않는다(7.1의 3·4·5).
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type ChainLog, getLatestBlock } from "../src/chain/client.ts";
import { subscribeLogs } from "../src/chain/subscribe.ts";
import { PendingQueue } from "../src/pipeline/queue.ts";
import { applyLiveLog, recoverToConfirmed } from "../src/sync/recovery.ts";
import {
  type CollectorTestBed,
  revertChain,
  sendIssue,
  setupCollectorBed,
  snapshotChain,
  teardownCollectorBed,
  uniqueIds,
} from "./support.ts";

async function waitFor(
  check: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const started = Date.now();
  for (;;) {
    if (await check()) {
      return;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`시간 안에 반영되지 않았다: ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe("구독 반영 (Hardhat 노드 WebSocket)", () => {
  let bed: CollectorTestBed;
  let snapshotId: string;

  beforeAll(async () => {
    snapshotId = await snapshotChain();
    bed = await setupCollectorBed();
    await recoverToConfirmed(bed.ctx);
  });

  afterAll(async () => {
    await teardownCollectorBed(bed);
    await revertChain(snapshotId);
  });

  test("구독 알림이 평상시에 바로 반영된다", async () => {
    const received: ChainLog[] = [];
    const subscription = subscribeLogs(
      bed.config.rpcWsUrl,
      bed.config.contractAddress,
      {
        onLog: (log) => {
          received.push(log);
        },
        onDisconnect: () => undefined,
      },
      bed.config.rpcRequestTimeoutMs,
    );
    try {
      const { requestId, equipmentId } = uniqueIds();
      const issued = await sendIssue(bed, { requestId, equipmentId });
      await waitFor(async () => received.length > 0, 10_000, "구독 알림 도착");
      for (const log of received) {
        await applyLiveLog(bed.ctx, log);
      }
      const poolClient = await bed.pool.connect();
      try {
        const { rows } = await poolClient.query<{ status: string }>(
          "SELECT status FROM badge WHERE id = $1",
          [issued.badgeId.toString()],
        );
        expect(rows[0]?.status).toBe("ISSUED");
      } finally {
        poolClient.release();
      }
    } finally {
      subscription.stop();
    }
  });

  test("시작 중 도착한 알림은 복구 뒤에 반영된다", async () => {
    const pending = new PendingQueue<ChainLog>();
    const subscription = subscribeLogs(
      bed.config.rpcWsUrl,
      bed.config.contractAddress,
      {
        // 7.1의 3: 구독을 먼저 시작하고 알림은 쌓아 둔다.
        onLog: (log) => pending.push(log),
        onDisconnect: () => undefined,
      },
      bed.config.rpcRequestTimeoutMs,
    );
    try {
      const { requestId, equipmentId } = uniqueIds();
      const issued = await sendIssue(bed, { requestId, equipmentId });
      // 7.1의 4: 누락 복구(방금 보낸 이벤트가 다시 읽힌다).
      await recoverToConfirmed(bed.ctx);
      // 7.1의 5: 대기 큐를 도착 순서대로 반영한다(겹친 이벤트는 건너뛴다).
      for (const log of pending.drain()) {
        await applyLiveLog(bed.ctx, log);
      }
      const poolClient = await bed.pool.connect();
      try {
        const { rows } = await poolClient.query<{ status: string }>(
          "SELECT status FROM badge WHERE id = $1",
          [issued.badgeId.toString()],
        );
        expect(rows[0]?.status).toBe("ISSUED");
      } finally {
        poolClient.release();
      }
    } finally {
      subscription.stop();
    }
  });

  test("구독 로그에 블록 시각이 있다", async () => {
    const received: ChainLog[] = [];
    const subscription = subscribeLogs(
      bed.config.rpcWsUrl,
      bed.config.contractAddress,
      {
        onLog: (log) => {
          received.push(log);
        },
        onDisconnect: () => undefined,
      },
      bed.config.rpcRequestTimeoutMs,
    );
    try {
      const { requestId, equipmentId } = uniqueIds();
      await sendIssue(bed, { requestId, equipmentId });
      await waitFor(async () => received.length > 0, 10_000, "구독 알림 도착");
      const first = received[0];
      expect(first?.blockTimestamp).toBeInstanceOf(Date);
      const latest = await getLatestBlock(bed.ctx.http);
      expect(first?.blockNumber).toBeLessThanOrEqual(latest.number);
    } finally {
      subscription.stop();
    }
  });
});
