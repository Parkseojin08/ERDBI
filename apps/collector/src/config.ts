// 수집기 설정값 읽기. 공통 값은 루트 .env, 수집기 값은 apps/collector/.env에서 온다.
// 이름·기본값은 apps/collector/.env.example과 같다.
// RPC_REQUEST_TIMEOUT 기본값 5초는 확정값이다(API의 노드 요청 시간 제한과 같다, 재시도 없음).
import { isLowercaseAddress, type LowercaseAddress } from "@erbdi/shared";

export interface CollectorConfig {
  /** 노드 HTTP 주소 */
  readonly rpcHttpUrl: string;
  /** 노드 WebSocket 주소(같은 포트, 구독용) */
  readonly rpcWsUrl: string;
  /** 체인 ID */
  readonly chainId: number;
  /** 컨트랙트 주소(소문자) */
  readonly contractAddress: LowercaseAddress;
  readonly databaseUrl: string;
  /** 확정 대기 블록 수(로컬 0) */
  readonly confirmations: number;
  /** 정합성 확인 간격(밀리초) */
  readonly consistencyCheckIntervalMs: number;
  /** 재연결 간격(밀리초) */
  readonly reconnectIntervalMs: number;
  /** 단일 실행 잠금(pg_advisory_lock) 키 */
  readonly advisoryLockKey: number;
  /** 노드 요청 시간 제한(밀리초, 재시도 없음) */
  readonly rpcRequestTimeoutMs: number;
}

export class CollectorConfigError extends Error {
  override readonly name = "CollectorConfigError";
}

const DEFAULTS = {
  RPC_HTTP_URL: "http://127.0.0.1:8545",
  RPC_WS_URL: "ws://127.0.0.1:8545",
  CHAIN_ID: "31337",
  CONFIRMATIONS: "0",
  CONSISTENCY_CHECK_INTERVAL: "60s",
  RECONNECT_INTERVAL: "1s",
  ADVISORY_LOCK_KEY: "3133701",
  RPC_REQUEST_TIMEOUT: "5s",
} as const;

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

type Env = Readonly<Record<string, string | undefined>>;

/** "60s", "15m" 같은 값을 밀리초로 바꾼다(API 설정과 같은 형식). */
export function parseCollectorDuration(name: string, value: string): number {
  const match = /^([1-9]\d*)([smhd])$/.exec(value);
  const unit = match?.[2] === undefined ? undefined : DURATION_UNITS_MS[match[2]];
  if (match === null || unit === undefined) {
    throw new CollectorConfigError(`${name}: 기간 형식이 아니다(예: 60s, 15m, 1h, 7d)`);
  }
  return Number(match[1]) * unit;
}

function read(env: Env, name: keyof typeof DEFAULTS): string {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? DEFAULTS[name] : value;
}

function readRequired(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (value === undefined || value === "") {
    throw new CollectorConfigError(`${name}: 설정값이 없다`);
  }
  return value;
}

function readInteger(env: Env, name: keyof typeof DEFAULTS, min: number, max: number): number {
  const value = read(env, name);
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || parsed < min || parsed > max) {
    throw new CollectorConfigError(`${name}: ${min} 이상 ${max} 이하의 정수가 아니다`);
  }
  return parsed;
}

/** 환경 변수에서 설정값을 읽는다. 값이 없거나 형식이 틀리면 CollectorConfigError다. */
export function loadCollectorConfig(env: Env): CollectorConfig {
  const contractAddress = readRequired(env, "CONTRACT_ADDRESS");
  if (!isLowercaseAddress(contractAddress)) {
    throw new CollectorConfigError("CONTRACT_ADDRESS: 소문자 0x 주소(42자)가 아니다");
  }
  return {
    rpcHttpUrl: read(env, "RPC_HTTP_URL"),
    rpcWsUrl: read(env, "RPC_WS_URL"),
    chainId: readInteger(env, "CHAIN_ID", 1, Number.MAX_SAFE_INTEGER),
    contractAddress,
    databaseUrl: readRequired(env, "DATABASE_URL"),
    confirmations: readInteger(env, "CONFIRMATIONS", 0, Number.MAX_SAFE_INTEGER),
    consistencyCheckIntervalMs: parseCollectorDuration(
      "CONSISTENCY_CHECK_INTERVAL",
      read(env, "CONSISTENCY_CHECK_INTERVAL"),
    ),
    reconnectIntervalMs: parseCollectorDuration(
      "RECONNECT_INTERVAL",
      read(env, "RECONNECT_INTERVAL"),
    ),
    advisoryLockKey: readInteger(env, "ADVISORY_LOCK_KEY", 1, 2_147_483_647),
    rpcRequestTimeoutMs: parseCollectorDuration(
      "RPC_REQUEST_TIMEOUT",
      read(env, "RPC_REQUEST_TIMEOUT"),
    ),
  };
}
