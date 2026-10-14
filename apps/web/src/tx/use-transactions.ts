// 처리 중 트랜잭션의 상태 확인. 처리 중일 때만 간격으로 판정을 부르고,
// 반영됨·실패·대상 아님을 받으면 멈추고 그 해시를 지운다.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { api } from "../lib/api-client.ts";
import { txStatusIntervalMs } from "./config.ts";
import { addTxNotice } from "./notices.ts";
import { removeTxHash, txStorage } from "./storage.ts";

/** 보관된 처리 중 해시 목록. 바뀌면 다시 그린다. */
export function useTxHashes(): string[] {
  return useSyncExternalStore(txStorage.subscribe, txStorage.getSnapshot);
}

/** 해시 1건의 판정을 확인한다. 끝난 해시는 보관·조회에서 지운다. */
export function useTxStatus(hash: string) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["tx", hash],
    queryFn: () => api.getTransaction(hash),
    refetchInterval: (query) => {
      if (query.state.error) return false;
      const result = query.state.data?.result;
      // 처리 중일 때만 확인한다. 결과가 없거나 끝나면 멈춘다.
      return result === undefined || result === "pending" ? txStatusIntervalMs() : false;
    },
    retry: false,
  });
  const result = status.data?.result;
  useEffect(() => {
    if (result === undefined || result === "pending") return;
    // 판정을 받은 때 해시를 지우고 확인을 멈춘다. 반영됨·실패는 안내로 옮긴다.
    removeTxHash(hash);
    if (result === "confirmed" || result === "failed") {
      addTxNotice({ hash, kind: result });
    }
    if (result === "confirmed") {
      // 반영됨이면 신청·장비·통계 조회를 모두 다시 받는다.
      void queryClient.invalidateQueries({ queryKey: ["requests"] });
      void queryClient.invalidateQueries({ queryKey: ["equipment"] });
      void queryClient.invalidateQueries({ queryKey: ["statistics"] });
    }
    queryClient.removeQueries({ queryKey: ["tx", hash] });
  }, [result, hash, queryClient]);
  return status;
}
