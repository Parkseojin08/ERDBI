// WebSocket logs 구독. 자동 재연결은 하지 않는다.
// close·오류를 받으면 끊김으로 알리고, 호출자가 7.3 순서(초기화 확인 → 재구독 → 누락 복구)로
// 다시 연결한다. 재연결 때 쌓아 둔 알림과 진행 중이던 경로는 버린다.
import type { LowercaseAddress } from "@erbdi/shared";
import type { Hex } from "viem";
import type { ChainLog } from "./client.ts";
import { normalizeAddress, normalizeHash } from "@erbdi/shared";

/** 전역 WebSocket의 최소 모양(DOM lib 없이 쓴다. 실행은 Node 24 전역을 쓴다). */
interface WsSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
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

interface RpcMessage {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: unknown;
  readonly method?: string;
  readonly params?: {
    readonly subscription?: unknown;
    readonly result?: unknown;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseLog(value: unknown): ChainLog | null {
  if (!isRecord(value)) {
    return null;
  }
  const blockNumber = value["blockNumber"];
  const logIndex = value["logIndex"];
  const blockHash = value["blockHash"];
  const transactionHash = value["transactionHash"];
  const address = value["address"];
  const topics = value["topics"];
  const data = value["data"];
  if (
    typeof blockNumber !== "string" ||
    typeof logIndex !== "string" ||
    typeof blockHash !== "string" ||
    typeof transactionHash !== "string" ||
    typeof address !== "string" ||
    !Array.isArray(topics) ||
    typeof data !== "string"
  ) {
    return null;
  }
  let blockTimestamp: Date | null = null;
  if (typeof value["blockTimestamp"] === "string") {
    const parsed = Number(value["blockTimestamp"]);
    if (Number.isFinite(parsed)) {
      blockTimestamp = new Date(parsed * 1000);
    }
  }
  return {
    address: normalizeAddress(address),
    blockHash: normalizeHash(blockHash),
    blockNumber: Number(blockNumber),
    transactionHash: normalizeHash(transactionHash),
    logIndex: Number(logIndex),
    topics: topics as Hex[],
    data: data as Hex,
    removed: value["removed"] === true,
    blockTimestamp,
  };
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

  socket.onopen = () => {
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
  };

  socket.onmessage = (event: { data: unknown }) => {
    if (stopped || typeof event.data !== "string") {
      return;
    }
    let message: RpcMessage;
    try {
      message = JSON.parse(event.data) as RpcMessage;
    } catch {
      return;
    }
    if (message.id === 1 && !settled) {
      settled = true;
      clearTimeout(timer);
      if (typeof message.result === "string") {
        subscriptionId = message.result;
        callbacks.onSubscribed?.();
      } else {
        callbacks.onDisconnect("구독 요청이 거부됐다");
      }
      return;
    }
    if (message.method === "eth_subscription") {
      const id = message.params?.subscription;
      if (id !== subscriptionId) {
        return;
      }
      const log = parseLog(message.params?.result);
      if (log !== null) {
        callbacks.onLog(log);
      }
    }
  };

  socket.onerror = () => {
    if (!stopped) {
      disconnect("WebSocket 오류로 연결이 끊겼다");
    }
  };

  socket.onclose = () => {
    if (!stopped) {
      disconnect("WebSocket 연결이 닫혔다");
    }
  };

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
