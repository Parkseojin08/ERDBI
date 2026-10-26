// 실행 잠금. 잠금 전용 pg.Client 1개로 advisory lock을 잡는다.
// 잠금을 못 얻으면 다른 수집기가 실행 중이므로 종료한다.
// 반영용 Pool 연결로는 잠금을 잡지 않는다(반영 트랜잭션과 분리한다).
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { DbClient } from "../db/pool.ts";

/**
 * 잠금 전용 연결(4.6). 수집기 실행 조립(runtime.ts)은 이 모양만 보고,
 * 단위 테스트는 가짜 연결을 넣는다.
 */
export interface LockConnection {
  /** 잠금·실행 토큰 쿼리용. */
  readonly db: DbClient;
  connect(): Promise<void>;
  end(): Promise<void>;
  /** 연결의 error·end 알림을 받는다. 둘 다 올 수 있다. */
  onLost(listener: () => void): void;
}

/** pg.Client로 잠금 전용 연결을 만든다(아직 맺지 않은 상태). */
export function createPgLockConnection(databaseUrl: string): LockConnection {
  const client = new Client({ connectionString: databaseUrl });
  // error 수신자가 없으면 프로세스가 죽는다. 끊김 처리는 onLost 수신자가 한다.
  client.on("error", () => undefined);
  return {
    db: client,
    connect: async () => {
      await client.connect();
    },
    end: () => client.end(),
    onLost: (listener) => {
      client.on("error", listener);
      client.on("end", listener);
    },
  };
}

/** 자문 잠금을 시도한다. 얻으면 true다(행 잠금이 아니라 세션 잠금이다). */
export async function tryAdvisoryLock(client: DbClient, key: number): Promise<boolean> {
  const { rows } = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_lock($1) AS locked",
    [key],
  );
  return rows[0]?.locked ?? false;
}

/** 자문 잠금을 놓는다. 종료 때만 쓴다(재연결·재시도 중에는 유지한다). */
export async function unlockAdvisory(client: DbClient, key: number): Promise<void> {
  await client.query("SELECT pg_advisory_unlock($1)", [key]);
}

/** 새 실행 토큰(UUID). sync_state.run_token에 기록한다. */
export function newRunToken(): string {
  return randomUUID();
}
