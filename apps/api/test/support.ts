// 통합 테스트 공통: 실제 설정값, 시험용 지갑 주소, 시험 데이터 정리, 체인 스냅샷·되돌리기.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";
import type { Pool } from "pg";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { type AppConfig, loadConfig } from "../src/config/config.ts";
import type { NewUserSession } from "../src/users/users.repository.ts";

/** 루트 .env와 apps/api/.env의 값(vitest.integration.config.ts가 읽어 둔다). */
export function loadTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...loadConfig(process.env), ...overrides };
}

/** 다른 데이터와 겹치지 않는 무작위 지갑 주소(소문자). */
export function randomAddress(): LowercaseAddress {
  return `0x${randomBytes(20).toString("hex")}`;
}

/** 시험이 만든 사용자를 지운다. 세션 행(user_session)은 외래 키 ON DELETE CASCADE로 함께 지워진다. */
export async function deleteUsers(pool: Pool, addresses: readonly string[]): Promise<void> {
  await pool.query("DELETE FROM users WHERE wallet_address = ANY($1)", [addresses]);
}

/** 시험용 새 세션 값(무작위 해시). 만료는 지금부터의 ms. 절대 만료는 유휴 만료보다 이르지 않게 둔다. */
export function newSession(expiresInMs = 60_000, absoluteInMs = Math.max(expiresInMs, 120_000)) {
  return {
    sessionId: randomUUIDv7(),
    hash: randomBytes(32).toString("hex"),
    // DB의 TIMESTAMPTZ는 마이크로초까지라 ms 값은 그대로 돌아온다.
    expiresAt: new Date(Date.now() + expiresInMs),
    absoluteExpiresAt: new Date(Date.now() + absoluteInMs),
  } satisfies NewUserSession;
}

export interface SessionRow {
  readonly id: string;
  readonly hash: string;
  readonly expiresAt: Date;
  readonly absoluteExpiresAt: Date;
}

/** 그 지갑 사용자의 세션 행(만든 순서). */
export async function sessionRows(pool: Pool, walletAddress: string): Promise<SessionRow[]> {
  const { rows } = await pool.query<SessionRow>(
    `SELECT s.id, s.refresh_token_hash AS hash, s.expires_at AS "expiresAt",
            s.absolute_expires_at AS "absoluteExpiresAt"
     FROM user_session s JOIN users u ON u.id = s.user_id
     WHERE u.wallet_address = $1
     ORDER BY s.created_at, s.id`,
    [walletAddress],
  );
  return rows;
}

/** 노드 JSON-RPC를 직접 부른다(evm_snapshot·evm_revert용. collector 통합 테스트와 같은 방식). */
async function nodeRpc(
  rpcHttpUrl: string,
  method: string,
  params: unknown[] = [],
): Promise<unknown> {
  const response = await fetch(rpcHttpUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null) {
    throw new Error(`노드 응답이 객체가 아니다: ${method}`);
  }
  if ("error" in body && body.error !== undefined && body.error !== null) {
    throw new Error(`노드 요청 실패: ${method} ${JSON.stringify(body.error)}`);
  }
  return "result" in body ? body.result : undefined;
}

/** 체인 스냅샷. 끝에 revertChain으로 되돌린다. */
export async function snapshotChain(rpcHttpUrl: string): Promise<string> {
  const result = await nodeRpc(rpcHttpUrl, "evm_snapshot");
  if (typeof result !== "string") {
    throw new Error("스냅샷 ID가 문자열이 아니다");
  }
  return result;
}

/** 스냅샷으로 되돌린다. 그 뒤에 쌓인 블록·로그·상태가 모두 사라진다. */
export async function revertChain(rpcHttpUrl: string, snapshotId: string): Promise<void> {
  const result = await nodeRpc(rpcHttpUrl, "evm_revert", [snapshotId]);
  if (result !== true) {
    throw new Error("스냅샷으로 되돌리지 못했다");
  }
}

/** Hardhat 노드 기본 계정의 니모닉. 공개된 값이라 로컬 시험에만 쓴다(이더리움 개발 네트워크 설계 4절). */
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

export interface TestWallet {
  /** 로그인 메시지에 서명하는 계정. 트랜잭션은 보내지 않는다. */
  readonly account: HDAccount;
  readonly address: LowercaseAddress;
}

/** Hardhat 기본 계정. 0번 관리 권한, 1번 관리자, 3번부터 대여자. */
export function hardhatAccount(index: number): TestWallet {
  const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index });
  return { account, address: normalizeAddress(account.address) };
}
