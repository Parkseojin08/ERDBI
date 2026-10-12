// 통합 테스트 공통: 실제 설정값, 시험용 지갑 주소, 시험 데이터 정리.
import { randomBytes } from "node:crypto";
import type { LowercaseAddress } from "@erbdi/shared";
import type { Pool } from "pg";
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
