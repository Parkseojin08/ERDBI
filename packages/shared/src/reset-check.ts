// 체인 초기화(또는 되돌림) 감지 조건. DB·노드 접근은 수집기에 두고
// 비교 조건 자체는 순수 함수로 둔다(API와 공유, 수집기 문서 6절).
// 저장한 체인 ID·컨트랙트 주소가 설정값과 다르거나,
// 저장한 확인 완료 블록·마지막 반영 블록의 해시가 노드의 같은 번호 블록 해시와 다르거나
// 그 블록이 없으면 초기화로 본다.

/** 비교에 필요한 저장값(`sync_state` 1행의 일부). */
export interface StoredChainState {
  readonly chainId: number;
  readonly contractAddress: string;
  readonly checkedBlockNumber: number | null;
  readonly checkedBlockHash: string | null;
  readonly lastAppliedBlockNumber: number | null;
  readonly lastAppliedBlockHash: string | null;
}

/** 설정값(루트 .env의 공통 값). */
export interface ExpectedChainState {
  readonly chainId: number;
  readonly contractAddress: string;
}

/**
 * 노드의 블록 해시 조회. 같은 번호 블록의 해시(소문자)를 돌려주고
 * 블록이 없으면 null이다. 비교만 하므로 호출자가 소문자로 맞춘다.
 */
export type BlockHashLookup = (blockNumber: number) => Promise<string | null>;

/** 초기화로 본 이유. null이면 초기화가 아니다. */
export type ResetReason = string;

/**
 * 초기화 감지 조건을 순서대로 검사한다. 첫 불일치 이유를 돌려준다.
 * 번호·해시는 함께 비어 있거나 함께 있어야 한다(DB CHECK와 같은 전제).
 */
export async function detectChainReset(
  stored: StoredChainState,
  expected: ExpectedChainState,
  lookupHash: BlockHashLookup,
): Promise<ResetReason | null> {
  if (stored.chainId !== expected.chainId) {
    return `체인 ID가 다르다(저장 ${stored.chainId}, 설정 ${expected.chainId})`;
  }
  if (stored.contractAddress.toLowerCase() !== expected.contractAddress.toLowerCase()) {
    return "컨트랙트 주소가 다르다";
  }
  const checked = await blockMismatch(
    stored.checkedBlockNumber,
    stored.checkedBlockHash,
    "확인 완료 블록",
    lookupHash,
  );
  if (checked !== null) {
    return checked;
  }
  return blockMismatch(
    stored.lastAppliedBlockNumber,
    stored.lastAppliedBlockHash,
    "마지막 반영 블록",
    lookupHash,
  );
}

async function blockMismatch(
  blockNumber: number | null,
  storedHash: string | null,
  label: string,
  lookupHash: BlockHashLookup,
): Promise<ResetReason | null> {
  if (blockNumber === null || storedHash === null) {
    return null;
  }
  const nodeHash = await lookupHash(blockNumber);
  if (nodeHash === null) {
    return `${label} ${blockNumber}번이 노드에 없다`;
  }
  if (nodeHash.toLowerCase() !== storedHash.toLowerCase()) {
    return `${label} ${blockNumber}번의 해시가 다르다`;
  }
  return null;
}
