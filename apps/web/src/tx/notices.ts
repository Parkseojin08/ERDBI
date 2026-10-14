// 판정 결과의 웹 메모리 안내. 반영됨·실패는 해시를 지우기 전에 결과를 여기로 옮긴다.
// 저장하지 않아 새로고침, 탭 닫기, 로그아웃, 계정 바뀜 때 사라진다.
import { useSyncExternalStore } from "react";

export interface TxNotice {
  /** 판정받은 해시(소문자). */
  readonly hash: string;
  readonly kind: "confirmed" | "failed";
}

let notices: TxNotice[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): TxNotice[] {
  return notices;
}

/** 안내를 더한다. 같은 해시는 덮어쓴다. */
export function addTxNotice(notice: TxNotice): void {
  notices = [...notices.filter((candidate) => candidate.hash !== notice.hash), notice];
  notify();
}

/** 메모리의 안내를 모두 지운다(로그아웃·계정 바뀜 때). */
export function clearTxNotices(): void {
  if (notices.length > 0) {
    notices = [];
    notify();
  }
}

export function useTxNotices(): TxNotice[] {
  return useSyncExternalStore(subscribe, snapshot);
}
