// 설정값 읽기(구현 계획 4.1). 공통 값은 루트 .env, API 값은 apps/api/.env에서 온다.
// 비밀값(JWT_ACCESS_SECRET·JWT_REFRESH_SECRET·DATABASE_URL·R2_*)은 기본값이 없다.
import { isLowercaseAddress, type LowercaseAddress } from "@erbdi/shared";

/** Cloudflare R2 접속 값(백엔드 API 설계 4절 장비 사진). 트랜잭션 서명 키가 아니다. */
export interface R2Config {
  /** 계정 ID(32자리 16진수). 엔드포인트는 코드가 조립한다 */
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** 비공개 버킷 이름 */
  readonly bucket: string;
}

export interface AppConfig {
  /** 노드 HTTP 주소 */
  readonly rpcHttpUrl: string;
  /** 체인 ID. SIWE 메시지의 Chain ID와 같아야 한다 */
  readonly chainId: number;
  /** 컨트랙트 주소(소문자) */
  readonly contractAddress: LowercaseAddress;
  readonly databaseUrl: string;
  readonly apiPort: number;
  /** 웹 주소(출처). Origin 확인과 SIWE 도메인·URI 검증에 쓴다 */
  readonly webOrigin: string;
  readonly jwtAccessSecret: string;
  readonly jwtRefreshSecret: string;
  readonly accessTokenTtlMs: number;
  /** refresh 유휴 만료: 회전할 때마다 이만큼 늘어난다(절대 만료를 넘지 않는다) */
  readonly refreshTokenTtlMs: number;
  /** refresh 절대 만료: 세션(로그인)을 만든 때부터. 지나면 다시 지갑 서명으로 로그인한다 */
  readonly refreshAbsoluteTtlMs: number;
  readonly nonceTtlMs: number;
  readonly r2: R2Config;
  /** 장비 사진 크기 상한(바이트) */
  readonly photoMaxBytes: number;
}

/** Nest 주입 토큰 */
export const APP_CONFIG = Symbol("APP_CONFIG");

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

const DEFAULTS = {
  RPC_HTTP_URL: "http://127.0.0.1:8545",
  CHAIN_ID: "31337",
  API_PORT: "3000",
  WEB_ORIGIN: "http://localhost:5173",
  ACCESS_TOKEN_TTL: "15m",
  REFRESH_TOKEN_TTL: "7d",
  REFRESH_ABSOLUTE_TTL: "30d",
  NONCE_TTL: "5m",
  // 5 MiB (2026-10-13 결정)
  PHOTO_MAX_BYTES: "5242880",
} as const;

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** JWT 비밀값 형식: 16진수 64자 이상(256비트 이상, HS256 키 길이). 생성법은 apps/api/.env.example */
const SECRET_PATTERN = /^[0-9a-f]{64,}$/i;

/** "15m", "7d", "30s" 같은 값을 밀리초로 바꾼다. */
export function parseDuration(name: string, value: string): number {
  const match = /^([1-9]\d*)([smhd])$/.exec(value);
  const unit = match?.[2] === undefined ? undefined : DURATION_UNITS_MS[match[2]];
  if (match === null || unit === undefined) {
    throw new ConfigError(`${name}: 기간 형식이 아니다(예: 30s, 15m, 1h, 7d)`);
  }
  return Number(match[1]) * unit;
}

type Env = Readonly<Record<string, string | undefined>>;

function read(env: Env, name: keyof typeof DEFAULTS): string {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? DEFAULTS[name] : value;
}

function readRequired(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (value === undefined || value === "") {
    throw new ConfigError(`${name}: 설정값이 없다`);
  }
  return value;
}

function readInteger(
  env: Env,
  name: "CHAIN_ID" | "API_PORT" | "PHOTO_MAX_BYTES",
  max: number,
): number {
  const value = read(env, name);
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || parsed < 1 || parsed > max) {
    throw new ConfigError(`${name}: 1 이상 ${max} 이하의 정수가 아니다`);
  }
  return parsed;
}

function readSecret(env: Env, name: string): string {
  const value = readRequired(env, name);
  if (!SECRET_PATTERN.test(value)) {
    throw new ConfigError(`${name}: 16진수 64자(256비트) 이상이어야 한다`);
  }
  return value;
}

function readOrigin(env: Env): string {
  const value = read(env, "WEB_ORIGIN");
  let origin: string;
  try {
    origin = new URL(value).origin;
  } catch {
    throw new ConfigError("WEB_ORIGIN: URL 형식이 아니다");
  }
  if (origin !== value) {
    throw new ConfigError("WEB_ORIGIN: 출처만 적는다(예: http://localhost:5173, 끝에 / 없음)");
  }
  return value;
}

function readR2(env: Env): R2Config {
  const accountId = readRequired(env, "R2_ACCOUNT_ID");
  if (!/^[0-9a-f]{32}$/i.test(accountId)) {
    throw new ConfigError("R2_ACCOUNT_ID: 계정 ID 32자리 16진수가 아니다(URL 아님)");
  }
  return {
    accountId,
    accessKeyId: readRequired(env, "R2_ACCESS_KEY_ID"),
    secretAccessKey: readRequired(env, "R2_SECRET_ACCESS_KEY"),
    bucket: readRequired(env, "R2_BUCKET"),
  };
}

/** 환경 변수에서 설정값을 읽는다. 값이 없거나 형식이 틀리면 ConfigError(값은 메시지에 넣지 않는다). */
export function loadConfig(env: Env): AppConfig {
  const contractAddress = readRequired(env, "CONTRACT_ADDRESS");
  if (!isLowercaseAddress(contractAddress)) {
    throw new ConfigError("CONTRACT_ADDRESS: 소문자 0x 주소(42자)가 아니다");
  }
  const jwtAccessSecret = readSecret(env, "JWT_ACCESS_SECRET");
  const jwtRefreshSecret = readSecret(env, "JWT_REFRESH_SECRET");
  if (jwtAccessSecret === jwtRefreshSecret) {
    throw new ConfigError("JWT_ACCESS_SECRET·JWT_REFRESH_SECRET: 서로 다른 값이어야 한다");
  }
  return {
    rpcHttpUrl: read(env, "RPC_HTTP_URL"),
    chainId: readInteger(env, "CHAIN_ID", Number.MAX_SAFE_INTEGER),
    contractAddress,
    databaseUrl: readRequired(env, "DATABASE_URL"),
    apiPort: readInteger(env, "API_PORT", 65_535),
    webOrigin: readOrigin(env),
    jwtAccessSecret,
    jwtRefreshSecret,
    accessTokenTtlMs: parseDuration("ACCESS_TOKEN_TTL", read(env, "ACCESS_TOKEN_TTL")),
    refreshTokenTtlMs: parseDuration("REFRESH_TOKEN_TTL", read(env, "REFRESH_TOKEN_TTL")),
    refreshAbsoluteTtlMs: parseDuration("REFRESH_ABSOLUTE_TTL", read(env, "REFRESH_ABSOLUTE_TTL")),
    nonceTtlMs: parseDuration("NONCE_TTL", read(env, "NONCE_TTL")),
    r2: readR2(env),
    photoMaxBytes: readInteger(env, "PHOTO_MAX_BYTES", Number.MAX_SAFE_INTEGER),
  };
}
