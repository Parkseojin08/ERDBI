// 통합 테스트 공통: 실제 설정값, 시험용 지갑 주소, 시험 데이터 정리.
import { randomBytes } from "node:crypto";
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";
import type { Pool } from "pg";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { type AppConfig, loadConfig } from "../src/config/config.ts";

/** 루트 .env와 apps/api/.env의 값(vitest.integration.config.ts가 읽어 둔다). */
export function loadTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...loadConfig(process.env), ...overrides };
}

/** 다른 데이터와 겹치지 않는 무작위 지갑 주소(소문자). */
export function randomAddress(): LowercaseAddress {
  return `0x${randomBytes(20).toString("hex")}`;
}

/** 시험이 만든 사용자를 지운다. 시험 데이터를 DB에 남기지 않는다. */
export async function deleteUsers(pool: Pool, addresses: readonly string[]): Promise<void> {
  await pool.query("DELETE FROM users WHERE wallet_address = ANY($1)", [addresses]);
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
