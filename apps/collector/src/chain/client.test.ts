// readBadgeView의 "배지 없음" 판정을 확인한다(DB·노드 없이 돈다).
// 같은 프로세스의 HTTP 서버가 노드 응답을 흉내 내고, viem HTTP 클라이언트가 실제로 감싼 오류를 본다.
// 되돌림 응답 본문은 Hardhat 3.18.1의 getBadge(999) eth_call 응답을 그대로 옮긴 것이다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { erbdiBadgeAbi } from "@erbdi/contracts";
import type { LowercaseAddress } from "@erbdi/shared";
import { encodeErrorResult, encodeFunctionResult } from "viem";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createHttpChainClient, readBadgeView } from "./client.ts";

const CONTRACT_ADDRESS: LowercaseAddress = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const TIMEOUT_MS = 200;

type Respond = (res: ServerResponse) => void;

function rpcError(res: ServerResponse, error: { code: number; message: string; data?: string }) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, error }));
}

/** 듣고 있는 포트. */
function portOf(target: Server): number {
  const address = target.address();
  if (address === null || typeof address === "string") {
    throw new Error("시험 서버의 포트를 알 수 없다");
  }
  return address.port;
}

let server: Server;
let url: string;
let respond: Respond;

beforeEach(async () => {
  respond = (res) => rpcError(res, { code: -32603, message: "설정하지 않은 응답" });
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    req.resume();
    req.on("end", () => respond(res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${portOf(server)}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("readBadgeView", () => {
  test("BadgeNotFound 되돌림만 배지 없음(null)이다", async () => {
    respond = (res) =>
      rpcError(res, {
        code: 3,
        message:
          "VM Exception while processing transaction: reverted with custom error 'BadgeNotFound(999)'",
        data: encodeErrorResult({ abi: erbdiBadgeAbi, errorName: "BadgeNotFound", args: [999n] }),
      });
    const client = createHttpChainClient(url, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 999n)).resolves.toBeNull();
  });

  test("조회 결과는 소문자 대여자 주소로 돌려준다", async () => {
    respond = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: encodeFunctionResult({
            abi: erbdiBadgeAbi,
            functionName: "getBadge",
            result: {
              requestId: 101n,
              equipmentId: 201n,
              renter: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
              status: 2,
            },
          }),
        }),
      );
    };
    const client = createHttpChainClient(url, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 1n)).resolves.toEqual({
      requestId: 101n,
      equipmentId: 201n,
      renter: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
      status: 2,
    });
  });

  test("다른 되돌림은 배지 없음으로 보지 않고 던진다", async () => {
    respond = (res) =>
      rpcError(res, {
        code: 3,
        message: "reverted with custom error 'BadgeNotRented(1, 1)'",
        data: encodeErrorResult({ abi: erbdiBadgeAbi, errorName: "BadgeNotRented", args: [1n, 1] }),
      });
    const client = createHttpChainClient(url, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 1n)).rejects.toThrow();
  });

  test("노드가 시간 제한 안에 답하지 않으면 던진다", async () => {
    // 응답하지 않고 연결을 붙잡아 둔다(afterEach가 닫는다).
    respond = () => undefined;
    const client = createHttpChainClient(url, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 1n)).rejects.toThrow(/timed out/i);
  });

  test("노드에 연결하지 못하면 던진다", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = portOf(closed);
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const client = createHttpChainClient(`http://127.0.0.1:${port}`, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 1n)).rejects.toThrow();
  });

  test("되돌림 자료가 없는 노드 내부 오류는 던진다", async () => {
    respond = (res) => rpcError(res, { code: -32603, message: "internal error" });
    const client = createHttpChainClient(url, TIMEOUT_MS);
    await expect(readBadgeView(client, CONTRACT_ADDRESS, 1n)).rejects.toThrow();
  });
});
