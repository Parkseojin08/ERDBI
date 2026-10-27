// 노드 읽기의 최신성(백엔드 API 설계 4.6절 "최신 블록까지"): 블록 번호를 캐시하지 않고 매번 노드에 묻는지,
// 처리 중 판단의 로그·블록 읽기가 그 번호를 그대로 쓰는지 가짜 JSON-RPC 노드로 확인한다.
// 실제 노드 조회는 통합 테스트(test/chain.service.hardhat.test.ts)가 본다.
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { TEST_CONFIG } from "../../testing/test-app.ts";
import { ChainService } from "./chain.service.ts";

interface RpcCall {
  readonly method: string;
  readonly params: readonly unknown[];
}

const BLOCK_HASH = `0x${"ab".repeat(32)}`;

/** JSON-RPC 요청 본문에서 메서드와 인자를 꺼낸다. */
function toRpcCall(message: unknown): RpcCall {
  if (typeof message !== "object" || message === null || !("method" in message)) {
    throw new Error("JSON-RPC 요청이 아니다");
  }
  const method = typeof message.method === "string" ? message.method : "";
  const params = "params" in message && Array.isArray(message.params) ? message.params : [];
  return { method, params };
}

function idOf(message: unknown): unknown {
  return typeof message === "object" && message !== null && "id" in message ? message.id : null;
}

describe("ChainService 블록 읽기 (가짜 노드)", () => {
  let server: Server;
  let chain: ChainService;
  let latest: bigint;
  const calls: RpcCall[] = [];

  function result(call: RpcCall): unknown {
    switch (call.method) {
      case "eth_blockNumber":
        return `0x${latest.toString(16)}`;
      case "eth_getLogs":
        return [];
      case "eth_getBlockByNumber":
        return {
          number: call.params[0],
          hash: BLOCK_HASH,
          parentHash: `0x${"00".repeat(32)}`,
          timestamp: "0x1",
          transactions: [],
          logsBloom: `0x${"00".repeat(256)}`,
          gasLimit: "0x1",
          gasUsed: "0x0",
          difficulty: "0x0",
          extraData: "0x",
          miner: `0x${"00".repeat(20)}`,
          nonce: "0x0000000000000000",
          sha3Uncles: `0x${"00".repeat(32)}`,
          size: "0x1",
          stateRoot: `0x${"00".repeat(32)}`,
          receiptsRoot: `0x${"00".repeat(32)}`,
          transactionsRoot: `0x${"00".repeat(32)}`,
          uncles: [],
        };
      default:
        throw new Error(`시험에 없는 메서드: ${call.method}`);
    }
  }

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on("end", () => {
        const message: unknown = JSON.parse(body);
        const call = toRpcCall(message);
        calls.push(call);
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ jsonrpc: "2.0", id: idOf(message), result: result(call) }));
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("가짜 노드의 포트를 알 수 없다");
    }
    chain = new ChainService({ ...TEST_CONFIG, rpcHttpUrl: `http://127.0.0.1:${address.port}` });
  });

  beforeEach(() => {
    calls.length = 0;
    latest = 16n;
  });

  afterAll(async () => {
    server.close();
    await once(server, "close");
  });

  test("최신 블록 번호를 캐시하지 않는다: 연달아 읽어도 매번 노드에 묻고 새 블록을 바로 본다", async () => {
    expect(await chain.blockNumber()).toBe(16n);
    latest = 17n; // 발급 트랜잭션이 채굴되어 블록이 하나 늘었다.
    expect(await chain.blockNumber()).toBe(17n);
    latest = 18n;
    expect(await chain.blockNumber()).toBe(18n);
    expect(calls.filter((call) => call.method === "eth_blockNumber")).toHaveLength(3);
  });

  test("반영 대기 로그는 받은 구간(최신 블록 번호까지)을 그대로 읽는다", async () => {
    latest = 42n;
    const to = await chain.blockNumber();
    await chain.badgeLogs(40n, to);
    const getLogs = calls.find((call) => call.method === "eth_getLogs");
    expect(getLogs?.params[0]).toMatchObject({
      address: TEST_CONFIG.contractAddress,
      fromBlock: "0x28",
      toBlock: "0x2a",
    });
  });

  test("확인 완료 블록의 해시는 그 번호로 매번 노드에서 읽는다", async () => {
    expect(await chain.blockHashOf(7n)).toBe(BLOCK_HASH);
    expect(await chain.blockHashOf(7n)).toBe(BLOCK_HASH);
    const reads = calls.filter((call) => call.method === "eth_getBlockByNumber");
    expect(reads).toHaveLength(2);
    expect(reads[0]?.params[0]).toBe("0x7");
  });
});
