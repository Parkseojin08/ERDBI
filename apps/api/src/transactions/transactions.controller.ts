import { Controller, Get, Header, Param } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { RequireRegistered } from "../auth/guards/require.ts";
import { ApiProblems } from "../common/problem.response.ts";
import { ProblemException } from "../common/problem.ts";
import { TransactionStatusResponse } from "./dto/transactions.dto.ts";
import { TransactionsService } from "./transactions.service.ts";

const HASH_PATTERN = "^0x[0-9a-f]{64}$";

@ApiTags("transactions")
@Controller("transactions")
export class TransactionsController {
  private readonly transactions: TransactionsService;

  constructor(transactions: TransactionsService) {
    this.transactions = transactions;
  }

  @Get(":hash")
  @RequireRegistered()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "트랜잭션 판정",
    description:
      "웹이 보관한 해시의 처리 중·반영됨·실패·대상 아님을 판정한다. 실패 이유는 넣지 않는다. 해시는 소문자로 바꿔 조회하고 응답의 해시는 소문자다.",
  })
  @ApiParam({
    name: "hash",
    description: "트랜잭션 해시. 소문자로 바꾼 뒤 형식을 본다. 형식이 아니면 not-found다.",
    schema: { type: "string", pattern: HASH_PATTERN },
  })
  @ApiOkResponse({ type: TransactionStatusResponse })
  @ApiProblems("not-found", "chain-unavailable")
  async judge(@Param("hash") hash: string): Promise<TransactionStatusResponse> {
    try {
      return await this.transactions.judge(hash);
    } catch (error) {
      // 해시 형식이 아니면 그런 트랜잭션이 있을 수 없으므로 not-found다(4단계 {id} 방식과 같음).
      if (error instanceof TypeError) {
        throw new ProblemException("not-found");
      }
      throw error;
    }
  }
}
