// 컨트랙트 관리자 확인 조회를 실제 Hardhat 노드에서 확인한다.
// 전제: npm run node → npm run contract:deploy (1번 계정이 관리자).
import { describe, expect, test } from "vitest";
import { ProblemException } from "../src/common/problem/problem.ts";
import { ChainService } from "../src/infra/chain/chain.service.ts";
import { hardhatAccount, loadTestConfig, randomAddress } from "./support.ts";

describe("ChainService (Hardhat 노드)", () => {
  const chain = new ChainService(loadTestConfig());

  test("1번 계정은 관리자다", async () => {
    expect(await chain.isAdmin(hardhatAccount(1).address)).toBe(true);
  });

  test("3번 계정(대여자)은 관리자가 아니다", async () => {
    expect(await chain.isAdmin(hardhatAccount(3).address)).toBe(false);
  });

  test("0번 계정(관리 권한)은 관리자가 아니다", async () => {
    expect(await chain.isAdmin(hardhatAccount(0).address)).toBe(false);
  });

  test("노드에 연결하지 못하면 chain-unavailable", async () => {
    const unreachable = new ChainService(loadTestConfig({ rpcHttpUrl: "http://127.0.0.1:1" }));
    await expect(unreachable.isAdmin(hardhatAccount(1).address)).rejects.toThrow(
      expect.objectContaining({ name: ProblemException.name, code: "chain-unavailable" }),
    );
  });

  test("컨트랙트가 없는 주소면 chain-unavailable", async () => {
    const wrong = new ChainService(loadTestConfig({ contractAddress: randomAddress() }));
    await expect(wrong.isAdmin(hardhatAccount(1).address)).rejects.toThrow(
      expect.objectContaining({ code: "chain-unavailable" }),
    );
  });
});
