// `sync_state` 테이블 쿼리(1행만, id = 1).
// sync_state를 바꾸는 쓰기는 트랜잭션의 첫 문장으로 실행 토큰을 확인한다.
// 일반 SELECT로 토큰을 확인하지 않는다(확인 뒤 바뀐 토큰을 막지 못한다).
import type { SyncStateRow } from "@erbdi/shared";
import type { DbClient } from "./pool.ts";

/** 다른 수집기가 덮어쓴 뒤의 쓰기다. 트랜잭션을 취소하고 처리를 멈춘다. */
export class RunTokenMismatchError extends Error {
  override readonly name = "RunTokenMismatchError";
}

interface SyncStateDbRow {
  chain_id: string;
  contract_address: string;
  checked_block_number: string | null;
  checked_block_hash: string | null;
  last_applied_block_number: string | null;
  last_applied_block_hash: string | null;
  run_token: string;
}

function toSyncStateRow(row: SyncStateDbRow): SyncStateRow {
  return {
    chainId: Number(row.chain_id),
    contractAddress: row.contract_address,
    checkedBlockNumber: row.checked_block_number === null ? null : Number(row.checked_block_number),
    checkedBlockHash: row.checked_block_hash,
    lastAppliedBlockNumber:
      row.last_applied_block_number === null ? null : Number(row.last_applied_block_number),
    lastAppliedBlockHash: row.last_applied_block_hash,
    runToken: row.run_token,
  };
}

/** sync_state 1행을 읽는다. 첫 실행이면 null이다. */
export async function getSyncState(client: DbClient): Promise<SyncStateRow | null> {
  const { rows } = await client.query<SyncStateDbRow>("SELECT * FROM sync_state WHERE id = 1");
  const row = rows[0];
  return row === undefined ? null : toSyncStateRow(row);
}

/** 첫 실행 행을 만든다. 두 블록은 비운다(0번 블록부터 복구). */
export async function insertSyncStateInitial(
  client: DbClient,
  initial: {
    readonly chainId: number;
    readonly contractAddress: string;
    readonly runToken: string;
  },
): Promise<void> {
  await client.query(
    "INSERT INTO sync_state (id, chain_id, contract_address, run_token) VALUES (1, $1, $2, $3)",
    [initial.chainId, initial.contractAddress, initial.runToken],
  );
}

/**
 * 실행 토큰 확인. 트랜잭션의 첫 문장으로 실행한다.
 * 0행이면 다른 수집기가 토큰을 바꿨으므로 RunTokenMismatchError를 던진다.
 */
export async function assertRunToken(client: DbClient, runToken: string): Promise<void> {
  const { rowCount } = await client.query(
    "UPDATE sync_state SET run_token = run_token WHERE id = 1 AND run_token = $1",
    [runToken],
  );
  if ((rowCount ?? 0) === 0) {
    throw new RunTokenMismatchError("실행 토큰이 바뀌었다. 다른 수집기가 기록했으므로 멈춘다.");
  }
}

/**
 * 새 실행 토큰을 기록한다. 잠금을 가진 수집기만 실행한다(시작·잠금 재획득 때).
 * 행이 없어 0행이면 false다. 호출 측이 행을 만든다(6.1의 1).
 */
export async function updateRunToken(client: DbClient, runToken: string): Promise<boolean> {
  const { rowCount } = await client.query("UPDATE sync_state SET run_token = $1 WHERE id = 1", [
    runToken,
  ]);
  return (rowCount ?? 0) > 0;
}

/** 확인 완료 블록을 옮긴다. 토큰 확인과 같은 트랜잭션에서 쓴다. */
export async function updateCheckedBlock(
  client: DbClient,
  blockNumber: number,
  blockHash: string,
): Promise<void> {
  await client.query(
    "UPDATE sync_state SET checked_block_number = $1, checked_block_hash = $2 WHERE id = 1",
    [blockNumber, blockHash],
  );
}

/** 마지막 반영 블록을 갱신한다. 이벤트 저장·배지 갱신과 같은 트랜잭션에서 쓴다. */
export async function updateLastAppliedBlock(
  client: DbClient,
  blockNumber: number,
  blockHash: string,
): Promise<void> {
  await client.query(
    "UPDATE sync_state SET last_applied_block_number = $1, last_applied_block_hash = $2 WHERE id = 1",
    [blockNumber, blockHash],
  );
}

/** 체인 초기화 때 새 체인 기준으로 비운다. reset.ts의 트랜잭션 안에서만 쓴다. */
export async function resetSyncState(
  client: DbClient,
  initial: { readonly chainId: number; readonly contractAddress: string },
): Promise<void> {
  await client.query(
    `UPDATE sync_state SET
       chain_id = $1,
       contract_address = $2,
       checked_block_number = NULL,
       checked_block_hash = NULL,
       last_applied_block_number = NULL,
       last_applied_block_hash = NULL
     WHERE id = 1`,
    [initial.chainId, initial.contractAddress],
  );
}
