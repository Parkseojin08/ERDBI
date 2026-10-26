// 트랜잭션 상태 판정(7.2절). 웹이 보관한 해시로 트랜잭션·영수증·badge_event를 확인한다.
// 조건 6개가 결과 4가지로 나뉜다. 해시를 보낸 사람이 누구인지는 따지지 않는다.
import type { LowercaseHash } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { TransactionResult } from "./dto/transactions.dto.ts";

@Injectable()
export class TransactionsService {
  private readonly badges: BadgesRepository;
  private readonly chain: ChainService;

  constructor(badges: BadgesRepository, chain: ChainService) {
    this.badges = badges;
    this.chain = chain;
  }

  /**
   * 판정. 해시는 소문자로 바꾸고 형식을 확인한 값을 받는다(컨트롤러가 한다).
   * 대문자 해시로 조회하면 영수증 성공인데 badge_event에서 못 찾아 처리 중으로 남는다.
   */
  async judge(lower: LowercaseHash): Promise<{ hash: string; result: TransactionResult }> {
    // 1. 노드에 트랜잭션 없음(체인 초기화·되돌림 전 해시) → 대상 아님.
    if ((await this.chain.transactionOf(lower)) === null) {
      return { hash: lower, result: "unrelated" };
    }
    // 2. 영수증 없음(채굴 대기 중) → 처리 중.
    const receipt = await this.chain.receiptOf(lower);
    if (receipt === null) {
      return { hash: lower, result: "pending" };
    }
    // 3. 영수증 실패 → 실패.
    if (receipt.status === "reverted") {
      return { hash: lower, result: "failed" };
    }
    // 4. 발급·수령·반납 로그 없음(관리자 등록·해제 등) → 대상 아님.
    if (!receipt.logs.some((log) => log.kind !== "ignored")) {
      return { hash: lower, result: "unrelated" };
    }
    // 5·6. badge_event에 그 해시 없음 → 처리 중, 있음 → 반영됨.
    return { hash: lower, result: (await this.badges.hasTxHash(lower)) ? "confirmed" : "pending" };
  }
}
