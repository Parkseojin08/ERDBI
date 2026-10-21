// 시작·잠금 재획득의 잠금·토큰 기록(6.1의 1, 6.4의 2)을 확인한다(DB 없이 돈다).
import type { LowercaseAddress } from "@erbdi/shared";
import { describe, expect, test } from "vitest";
import type { CollectorConfig } from "../config.ts";
import type { DbClient } from "../db/pool.ts";
import { beginRun } from "./startup.ts";

const CONTRACT_ADDRESS: LowercaseAddress = `0x${"1".repeat(40)}`;

const CONFIG: CollectorConfig = {
  rpcHttpUrl: "http://127.0.0.1:8545",
  rpcWsUrl: "ws://127.0.0.1:8545",
  chainId: 31337,
  contractAddress: CONTRACT_ADDRESS,
  databaseUrl: "postgres://localhost/erbdi",
  confirmations: 0,
  consistencyCheckIntervalMs: 60_000,
  reconnectIntervalMs: 1_000,
  advisoryLockKey: 3133701,
  rpcRequestTimeoutMs: 5_000,
};

const SYNC_ROW = {
  chain_id: "31337",
  contract_address: CONTRACT_ADDRESS,
  checked_block_number: "4",
  checked_block_hash: `0x${"0".repeat(64)}`,
  last_applied_block_number: null,
  last_applied_block_hash: null,
  run_token: "old-token",
};

interface FakeLockClient {
  readonly client: DbClient;
  readonly queries: Array<{ readonly text: string; readonly values?: unknown[] }>;
}

/**
 * 가짜 잠금 연결. locked는 pg_try_advisory_lock 결과, rowOnSelect는 SELECT로 읽히는 행 유무,
 * updateRows는 실행 토큰 UPDATE의 행 수다(읽은 뒤 삭제되는 경쟁은 rowOnSelect true·updateRows 0).
 */
function fakeLockClient(options: {
  readonly locked: boolean;
  readonly rowOnSelect: boolean;
  readonly updateRows: number;
}): FakeLockClient {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const client = {
    query: async (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      if (text.startsWith("SELECT pg_try_advisory_lock")) {
        return { rows: [{ locked: options.locked }], rowCount: 1 };
      }
      if (text.startsWith("SELECT * FROM sync_state")) {
        return options.rowOnSelect ? { rows: [SYNC_ROW], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (text.startsWith("UPDATE sync_state SET run_token = $1")) {
        return { rows: [], rowCount: options.updateRows };
      }
      if (text.startsWith("INSERT INTO sync_state")) {
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`예상하지 않은 쿼리: ${text}`);
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
  return { client: client as unknown as DbClient, queries };
}

function inserts(queries: FakeLockClient["queries"]) {
  return queries.filter((query) => query.text.startsWith("INSERT INTO sync_state"));
}

describe("beginRun (시작·잠금 재획득)", () => {
  test("잠금을 못 얻으면 locked=false이고 sync_state를 건드리지 않는다", async () => {
    const { client, queries } = fakeLockClient({
      locked: false,
      rowOnSelect: true,
      updateRows: 1,
    });

    expect(await beginRun(client, CONFIG)).toEqual({ locked: false });
    expect(queries.map((query) => query.text)).toEqual([
      "SELECT pg_try_advisory_lock($1) AS locked",
    ]);
  });

  test("행이 있으면 새 실행 토큰으로 UPDATE만 한다", async () => {
    const { client, queries } = fakeLockClient({ locked: true, rowOnSelect: true, updateRows: 1 });

    const begun = await beginRun(client, CONFIG);

    expect(begun).toMatchObject({ locked: true, createdRow: false });
    const update = queries.find((query) =>
      query.text.startsWith("UPDATE sync_state SET run_token"),
    );
    expect(update?.values).toEqual([begun.locked ? begun.runToken : null]);
    expect(inserts(queries)).toHaveLength(0);
  });

  test("행이 없으면 설정값과 새 실행 토큰으로 만든다", async () => {
    const { client, queries } = fakeLockClient({ locked: true, rowOnSelect: false, updateRows: 0 });

    const begun = await beginRun(client, CONFIG);

    expect(begun).toMatchObject({ locked: true, createdRow: true });
    expect(inserts(queries).map((query) => query.values)).toEqual([
      [31337, CONTRACT_ADDRESS, begun.locked ? begun.runToken : null],
    ]);
  });

  test("읽은 뒤 행이 지워져 UPDATE가 0행이면 INSERT로 만든다", async () => {
    const { client, queries } = fakeLockClient({ locked: true, rowOnSelect: true, updateRows: 0 });

    const begun = await beginRun(client, CONFIG);

    expect(begun).toMatchObject({ locked: true, createdRow: true });
    const texts = queries.map((query) => query.text);
    const updateIndex = texts.findIndex((text) =>
      text.startsWith("UPDATE sync_state SET run_token"),
    );
    const insertIndex = texts.findIndex((text) => text.startsWith("INSERT INTO sync_state"));
    expect(updateIndex).toBeGreaterThanOrEqual(0);
    expect(insertIndex).toBeGreaterThan(updateIndex);
    expect(inserts(queries).map((query) => query.values)).toEqual([
      [31337, CONTRACT_ADDRESS, begun.locked ? begun.runToken : null],
    ]);
  });
});
