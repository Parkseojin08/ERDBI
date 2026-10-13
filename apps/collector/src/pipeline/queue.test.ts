// 처리 순서를 확인한다(DB·노드 없이 돈다).
import { describe, expect, test } from "vitest";
import { PendingQueue, SerialPipeline, sortChainLogs } from "./queue.ts";

describe("SerialPipeline", () => {
  test("작업을 시작한 순서대로 한 번에 하나씩 실행한다", async () => {
    const pipeline = new SerialPipeline();
    const order: string[] = [];
    const first = pipeline.run(async () => {
      order.push("first-start");
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push("first-end");
      return 1;
    });
    const second = pipeline.run(async () => {
      order.push("second");
      return 2;
    });
    expect(await first).toBe(1);
    expect(await second).toBe(2);
    expect(order).toEqual(["first-start", "first-end", "second"]);
  });

  test("앞 작업이 실패해도 다음 작업은 돈다", async () => {
    const pipeline = new SerialPipeline();
    const failing = pipeline.run(async () => {
      throw new Error("실패");
    });
    await expect(failing).rejects.toThrow("실패");
    await expect(pipeline.run(async () => "다음")).resolves.toBe("다음");
  });
});

describe("PendingQueue", () => {
  test("도착 순서대로 쌓고 비운다", () => {
    const queue = new PendingQueue<number>();
    expect(queue.size).toBe(0);
    queue.push(1);
    queue.push(2);
    queue.push(3);
    expect(queue.size).toBe(3);
    expect(queue.drain()).toEqual([1, 2, 3]);
    expect(queue.size).toBe(0);
    expect(queue.drain()).toEqual([]);
  });
});

describe("sortChainLogs", () => {
  test("블록 번호, 로그 인덱스 순으로 정렬한다", () => {
    const logs = [
      { blockNumber: 5, logIndex: 2 },
      { blockNumber: 3, logIndex: 0 },
      { blockNumber: 5, logIndex: 0 },
    ];
    expect(sortChainLogs(logs)).toEqual([
      { blockNumber: 3, logIndex: 0 },
      { blockNumber: 5, logIndex: 0 },
      { blockNumber: 5, logIndex: 2 },
    ]);
    expect(logs[0]).toEqual({ blockNumber: 5, logIndex: 2 });
  });
});
