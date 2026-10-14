// 처리 중 트랜잭션 해시의 sessionStorage 보관. 해시만 둔다(확정 3번).
// 토큰·판정 결과·kind·식별자는 두지 않는다. 탭을 닫으면 사라진다.
import { isLowercaseHash } from "@erbdi/shared";

const KEY = "erbdi:tx-hashes";

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) listener();
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function readRaw(): string | null {
  const store = storage();
  if (store === null) return null;
  try {
    return store.getItem(KEY);
  } catch {
    return null;
  }
}

function parse(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item): item is string => isLowercaseHash(item)))];
  } catch {
    return [];
  }
}

function read(): string[] {
  return parse(readRaw());
}

// useSyncExternalStore의 getSnapshot은 저장 내용이 같으면 같은 참조를 돌려줘야 한다.
// 매번 새 배열을 만들면 React가 무한 갱신을 일으키므로, 저장된 원문이 바뀔 때만 다시 만든다.
let snapshotCache: { raw: string | null; hashes: string[] } | null = null;

function getSnapshot(): string[] {
  const raw = readRaw();
  if (snapshotCache === null || snapshotCache.raw !== raw) {
    snapshotCache = { raw, hashes: parse(raw) };
  }
  return snapshotCache.hashes;
}

function write(hashes: readonly string[]): void {
  storage()?.setItem(KEY, JSON.stringify(hashes));
}

/** 보관된 처리 중 해시. */
export function loadTxHashes(): string[] {
  return read();
}

/** 보낸 해시를 보관한다. */
export function addTxHash(hash: string): void {
  if (!isLowercaseHash(hash)) return;
  const hashes = read();
  if (!hashes.includes(hash)) {
    write([...hashes, hash]);
    notify();
  }
}

/** 판정이 끝난 해시를 지운다. */
export function removeTxHash(hash: string): void {
  const hashes = read();
  if (hashes.includes(hash)) {
    write(hashes.filter((candidate) => candidate !== hash));
    notify();
  }
}

/** 보관된 해시를 모두 지운다(로그아웃·계정 바뀜 때). */
export function clearTxHashes(): void {
  if (read().length > 0) {
    write([]);
    notify();
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

if (typeof window !== "undefined") {
  // 다른 탭에서 바뀌면 다시 읽는다.
  window.addEventListener("storage", (event) => {
    if (event.key === KEY) notify();
  });
}

export const txStorage = { subscribe, getSnapshot };
