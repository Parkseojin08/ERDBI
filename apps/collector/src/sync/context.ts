// 동기화 절차의 공통 문맥. 실행 토큰은 재연결 때마다 바뀌므로 함수로 읽는다.
import type { Pool } from "pg";
import type { PublicClient } from "viem";
import type { CollectorConfig } from "../config.ts";

export interface CollectorContext {
  readonly pool: Pool;
  readonly http: PublicClient;
  readonly config: CollectorConfig;
  getRunToken(): string;
}
