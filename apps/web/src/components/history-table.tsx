// 배지 이력 표(장비 상세·신청 상세). 종류, 일시, 서명자, 트랜잭션을 한 행에 둔다.
// 주소·해시는 칸 폭에서 말줄임으로 자르고, 글자 전체는 문서와 title에 남긴다.
import { historyTypeLabels } from "../features/requests/status.ts";
import type { BadgeHistoryItem } from "../lib/api-schema.ts";
import feedback from "./ui/feedback.module.css";
import table from "./ui/table.module.css";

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
                <span className={`${table.clip} ${table.mono}`} title={item.signer}>
                  <span className={table.cellLabel}>서명자</span>
                  {item.signer}
                </span>
              </td>
              <td className={table.truncate}>
                <span className={`${table.clip} ${table.mono}`} title={item.txHash}>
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
