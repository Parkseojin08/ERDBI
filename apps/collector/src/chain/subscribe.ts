// WebSocket logs 구독. 자동 재연결은 하지 않는다.
// close·오류를 받으면 끊김으로 알리고, 호출자가 7.3 순서(초기화 확인 → 재구독 → 누락 복구)로
// 다시 연결한다. 재연결 때 쌓아 둔 알림과 진행 중이던 경로는 버린다.
import { type LowercaseAddress, normalizeAddress, normalizeHash } from "@erbdi/shared";
import { type Hex, isHex } from "viem";
import type { ChainLog } from "./client.ts";

/** 전역 WebSocket의 최소 모양(DOM lib 없이 쓴다. 실행은 Node 24 전역을 쓴다). */
interface WsSocket {
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: () => void): void;
  readonly readyState: number;
  send(data: string): void;
  close(): void;
}

declare const WebSocket: {
  new (url: string): WsSocket;
  readonly OPEN: number;
};

interface SubscribeCallbacks {
  /** 구독 알림(도착 순서대로). */
  readonly onLog: (log: ChainLog) => void;
  /** 연결 끊김(close·오류·구독 실패). cleanup 뒤 재연결한다. */
  readonly onDisconnect: (reason: string) => void;
  /** 구독이 시작됐다(구독 ID 확보). 이때부터 온 알림만 받는다. */
  readonly onSubscribed?: () => void;
}

/** 실행 중인 구독. stop으로 닫는다(재연결 때는 stop 뒤 새로 구독한다). */
export interface LogSubscription {
  readonly stop: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hexNumber(value: unknown): number | null {
  if (typeof value !== "string" || !isHex(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseLog(value: unknown): ChainLog | null {
  if (!isRecord(value)) {
    return null;
  }
  const address = value["address"];
  const blockHash = value["blockHash"];
  const transactionHash = value["transactionHash"];
  const data = value["data"];
  const topics = value["topics"];
  if (
    typeof address !== "string" ||
    typeof blockHash !== "string" ||
    typeof transactionHash !== "string" ||
    !isHex(data) ||
    !Array.isArray(topics) ||
    !topics.every((topic): topic is Hex => isHex(topic))
  ) {
    return null;
  }
  const blockNumber = hexNumber(value["blockNumber"]);
  const logIndex = hexNumber(value["logIndex"]);
  if (blockNumber === null || logIndex === null) {
    return null;
  }
  let blockTimestamp: Date | null = null;
  if (typeof value["blockTimestamp"] === "string" && isHex(value["blockTimestamp"])) {
    const parsed = Number(value["blockTimestamp"]);
    if (Number.isFinite(parsed)) {
      blockTimestamp = new Date(parsed * 1000);
    }
  }
  try {
    return {
      address: normalizeAddress(address),
      blockHash: normalizeHash(blockHash),
      blockNumber,
      transactionHash: normalizeHash(transactionHash),
      logIndex,
      topics,
      data,
      removed: value["removed"] === true,
      blockTimestamp,
    };
  } catch {
    return null;
  }
}

/**
 * 컨트랙트 주소로 logs 구독을 시작한다.
 * 구독 요청 자체가 시간 제한 안에 끝나지 않으면 끊김으로 알린다.
 */
export function subscribeLogs(
  rpcWsUrl: string,
  contractAddress: LowercaseAddress,
  callbacks: SubscribeCallbacks,
  requestTimeoutMs: number,
): LogSubscription {
  const socket: WsSocket = new WebSocket(rpcWsUrl);
  let stopped = false;
  let subscriptionId: string | null = null;
  let settled = false;

  const timer = setTimeout(() => {
    if (!settled && !stopped) {
      settled = true;
      callbacks.onDisconnect(`구독 요청이 ${requestTimeoutMs}ms 안에 끝나지 않았다`);
      socket.close();
    }
  }, requestTimeoutMs);

  function disconnect(reason: string): void {
    if (settled && stopped) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    callbacks.onDisconnect(reason);
    try {
      socket.close();
    } catch {
      // 이미 닫혔다.
    }
  }

  socket.addEventListener("open", () => {
    if (stopped) {
      return;
    }
    socket.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_subscribe",
        params: ["logs", { address: contractAddress }],
      }),
    );
  });

  socket.addEventListener("message", (event: { data: unknown }) => {
    if (stopped || typeof event.data !== "string") {
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!isRecord(message)) {
      return;
    }
    if (message["id"] === 1 && !settled) {
      settled = true;
      clearTimeout(timer);
      if (typeof message["result"] === "string") {
        subscriptionId = message["result"];
        callbacks.onSubscribed?.();
      } else {
        callbacks.onDisconnect("구독 요청이 거부됐다");
      }
      return;
    }
    if (message["method"] === "eth_subscription") {
      const params = message["params"];
      if (!isRecord(params) || params["subscription"] !== subscriptionId) {
        return;
      }
      const log = parseLog(params["result"]);
      if (log !== null) {
        callbacks.onLog(log);
      }
    }
  });

  socket.addEventListener("error", () => {
    if (!stopped) {
      disconnect("WebSocket 오류로 연결이 끊겼다");
    }
  });

  socket.addEventListener("close", () => {
    if (!stopped) {
      disconnect("WebSocket 연결이 닫혔다");
    }
  });

  return {
    stop: () => {
      stopped = true;
      settled = true;
      clearTimeout(timer);
      try {
        if (subscriptionId !== null && socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "eth_unsubscribe",
              params: [subscriptionId],
            }),
          );
        }
      } catch {
        // 닫는 중 오류는 무시한다.
      }
      try {
        socket.close();
      } catch {
        // 이미 닫혔다.
      }
    },
  };
}
