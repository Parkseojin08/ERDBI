// 신청 생성 트랜잭션의 연결 처리. 실제 SQL은 test/equipment-requests.repository.test.ts(PostgreSQL)가 확인한다.
import type { Pool, PoolClient } from "pg";
import { describe, expect, test, vi } from "vitest";
import { RequestsRepository } from "./requests.repository.ts";

const INPUT = { userId: "00000000-0000-4000-8000-000000000001", equipmentId: "1", reason: "x" };

/** 문(SQL 앞부분)마다 결과·오류를 정하는 연결 대역 */
function fakeClient(fail: (sql: string) => Error | undefined) {
  const release = vi.fn<(error?: Error | boolean) => void>();
  const query = vi.fn((sql: string) => {
    const error = fail(sql);
    if (error !== undefined) {
      return Promise.reject(error);
    }
    if (sql.includes("EXISTS")) {
      return Promise.resolve({ rows: [{ inProgress: false }] });
    }
    if (sql.includes("INSERT")) {
      return Promise.resolve({ rows: [{ id: "7" }] });
    }
    return Promise.resolve({ rows: [] });
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
  const client = { query, release } as unknown as PoolClient;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 풀
  const pool = { connect: () => Promise.resolve(client) } as unknown as Pool;
  return { repository: new RequestsRepository(pool), release, query };
}

describe("RequestsRepository.create 연결 처리", () => {
  test("정상 경로는 오류 없이 release한다", async () => {
    const { repository, release } = fakeClient(() => undefined);

    expect(await repository.create(INPUT)).toBe("7");
    expect(release).toHaveBeenCalledExactlyOnceWith();
  });

  test("INSERT가 실패하고 ROLLBACK이 되면 오류 없이 release하고 원래 오류를 던진다", async () => {
    const insertError = new Error("insert 실패");
    const { repository, release, query } = fakeClient((sql) =>
      sql.includes("INSERT") ? insertError : undefined,
    );

    await expect(repository.create(INPUT)).rejects.toBe(insertError);
    expect(query).toHaveBeenCalledWith("ROLLBACK");
    expect(release).toHaveBeenCalledExactlyOnceWith();
  });

  test("ROLLBACK도 실패하면 그 오류를 release에 넘겨 연결을 버리고 원래 오류를 던진다", async () => {
    const insertError = new Error("insert 실패");
    const rollbackError = new Error("rollback 실패");
    const { repository, release } = fakeClient((sql) => {
      if (sql.includes("INSERT")) {
        return insertError;
      }
      return sql === "ROLLBACK" ? rollbackError : undefined;
    });

    await expect(repository.create(INPUT)).rejects.toBe(insertError);
    expect(release).toHaveBeenCalledExactlyOnceWith(rollbackError);
  });
});
