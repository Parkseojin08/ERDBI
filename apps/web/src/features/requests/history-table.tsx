// 배지 이력 표(장비 상세·신청 상세). 종류, 일시, 서명자, 트랜잭션을 한 행에 둔다.
// 주소·해시는 자르지 않고 칸 폭에서 줄을 바꿔 전체 값을 보인다.

import feedback from "@/components/ui/feedback.module.css";
import table from "@/components/ui/table.module.css";
import type { BadgeHistoryItem } from "@/lib/api-schema.ts";
import { historyTypeLabels } from "./status/status.ts";

export function HistoryTable({ items, caption }: { items: BadgeHistoryItem[]; caption: string }) {
  return (
    <div className={`${table.wrap} ${table.framed}`}>
      <table className={table.table}>
        <caption className={feedback.srOnly}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={table.shrink}>
              종류
            </th>
            <th scope="col" className={table.shrink}>
              일시
            </th>
            <th scope="col">서명자</th>
            <th scope="col">트랜잭션</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.txHash}-${item.type}`}>
              <td className={`${table.shrink} ${table.primary}`}>
                <span className={table.titleText}>{historyTypeLabels[item.type]}</span>
              </td>
              <td className={`${table.shrink} ${table.muted}`}>
                {new Date(item.blockTime).toLocaleString()}
              </td>
              <td className={table.truncate}>
                <span className={`${table.wrapAll} ${table.mono}`}>
                  <span className={table.cellLabel}>서명자</span>
                  {item.signer}
                </span>
              </td>
              <td className={table.truncate}>
                <span className={`${table.wrapAll} ${table.mono}`}>
                  <span className={table.cellLabel}>트랜잭션</span>
                  {item.txHash}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
