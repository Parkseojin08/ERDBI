import { isLowercaseHash } from "@erbdi/shared";
import { Controller, Get, Header, Param } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { RequireRegistered } from "../auth/guards/require.ts";
import { HASH_PATTERN } from "../common/patterns.ts";
import { ApiProblems } from "../common/problem/problem.response.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { TransactionStatusResponse } from "./dto/transactions.dto.ts";
import { TransactionsService } from "./transactions.service.ts";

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
  judge(@Param("hash") hash: string): Promise<TransactionStatusResponse> {
    // 소문자로 바꾼 뒤 형식을 본다(대문자 해시는 영수증 성공인데 badge_event에서 못 찾아 처리 중으로 남는다).
    // 형식이 아니면 그런 트랜잭션이 있을 수 없으므로 not-found다(4단계 {id} 방식과 같음).
    // 판정 중에 난 오류(TypeError 포함)는 not-found로 바꾸지 않는다. 서버 오류는 internal-error로 드러난다.
    const lower = hash.toLowerCase();
    if (!isLowercaseHash(lower)) {
      throw new ProblemException("not-found");
    }
    return this.transactions.judge(lower);
  }
}
