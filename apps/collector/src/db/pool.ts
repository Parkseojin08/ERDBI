// 반영용 pg Pool. 수집기는 badge·badge_event·sync_state 세 테이블만 쓴다.
// 잠금 전용 연결(pg.Client)은 lock/에서 따로 맺는다.
import { Pool } from "pg";

/** 반영용 Pool을 만든다. 쉬는 연결 오류는 호출자가 처리한다. */
export function createCollectorPool(
  databaseUrl: string,
  onIdleError: (error: Error) => void = () => undefined,
): Pool {
  const pool = new Pool({ connectionString: databaseUrl });
  // 쉬는 연결이 끊겨도 프로세스가 죽지 않게 한다. 다음 쿼리가 새 연결을 맺는다.
  pool.on("error", onIdleError);
  return pool;
}
