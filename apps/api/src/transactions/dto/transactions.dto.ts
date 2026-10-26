// GET /transactions/{hash}의 요청·응답 형식. 판정 결과 4가지만 둔다(7.2절).
// 실패 이유는 넣지 않는다(실패 이유는 웹이 지갑 오류에서만 얻는다).
import { ApiProperty, ApiSchema } from "@nestjs/swagger";
import { HASH_PATTERN } from "../../common/patterns.ts";

/** 판정 결과: 처리 중 / 반영됨 / 실패 / 대상 아님 */
export const TRANSACTION_RESULTS = ["pending", "confirmed", "failed", "unrelated"] as const;
export type TransactionResult = (typeof TRANSACTION_RESULTS)[number];

@ApiSchema({ name: "TransactionStatus" })
export class TransactionStatusResponse {
  @ApiProperty({ description: "조회한 트랜잭션 해시(소문자).", pattern: HASH_PATTERN })
  hash!: string;

  @ApiProperty({
    description:
      "판정 결과. pending 처리 중 / confirmed 반영됨 / failed 실패 / unrelated 대상 아님. 실패 이유는 넣지 않는다.",
    enum: TRANSACTION_RESULTS,
  })
  result!: TransactionResult;
}
