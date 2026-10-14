// 시험 전송 로직(scripts/send-tx-core.ts) 테스트.
// 채굴된 트랜잭션은 성공·실패와 무관하게 해시와 영수증을 얻고, 채굴되지 않은 전송은 원인만 얻는다.
// 실제 `npm run node`에 대한 실행 확인은 `npm run contract:send-tx`로 따로 한다.
/* oxlint-disable typescript/no-floating-promises -- node:test의 describe·it은 Promise를 돌려주지만 러너가 완료를 기다린다 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { encodeFunctionData } from "viem";
import { deployErbdiBadge } from "../scripts/deploy-core.ts";
import { sendAndLocate } from "../scripts/send-tx-core.ts";
import { erbdiBadgeAbi } from "../src/index.ts";

async function setup() {
  const connection = await network.create();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const wallets = await viem.getWalletClients();
  const admin = wallets[1];
  const renter = wallets[3];
  assert.ok(admin !== undefined && renter !== undefined);
  const { address } = await deployErbdiBadge(viem);
  const issueData = (requestId: bigint, equipmentId: bigint) =>
    encodeFunctionData({
      abi: erbdiBadgeAbi,
      functionName: "issueBadge",
      args: [requestId, equipmentId, renter.account.address],
    });
  return { connection, publicClient, admin, address, issueData };
}

describe("시험 전송 로직", async () => {
  it("성공한 트랜잭션은 소문자 해시와 success 영수증을 돌려준다", async () => {
    const { connection, publicClient, admin, address, issueData } = await setup();
    try {
      const outcome = await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(101n, 201n),
        gas: null,
      });
      assert.ok(outcome.mined);
      assert.equal(outcome.nodeError, null);
      assert.match(outcome.hash, /^0x[0-9a-f]{64}$/);
      assert.equal(outcome.receipt.status, "success");
      assert.equal(outcome.receipt.transactionHash.toLowerCase(), outcome.hash);
      assert.ok(outcome.receipt.logs.length > 0);
    } finally {
      await connection.close();
    }
  });

  it("가스를 지정해 보낸 규칙 위배 호출은 채굴되고 reverted 영수증과 해시를 돌려준다", async () => {
    const { connection, publicClient, admin, address, issueData } = await setup();
    try {
      await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(101n, 201n),
        gas: null,
      });
      const blockBefore = await publicClient.getBlockNumber();
      const nonceBefore = await publicClient.getTransactionCount({
        address: admin.account.address,
      });

      // 같은 장비에 두 번째 발급: 컨트랙트가 revert한다.
      const outcome = await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(102n, 201n),
        gas: 300_000n,
      });
      assert.ok(outcome.mined);
      assert.match(outcome.hash, /^0x[0-9a-f]{64}$/);
      assert.equal(outcome.receipt.status, "reverted");
      assert.equal(outcome.receipt.logs.length, 0);
      assert.equal(outcome.receipt.blockNumber, blockBefore + 1n);
      assert.equal(outcome.receipt.from.toLowerCase(), admin.account.address.toLowerCase());
      assert.ok(outcome.nodeError?.includes("EquipmentHasActiveBadge"));
      const transaction = await publicClient.getTransaction({ hash: outcome.hash });
      assert.equal(transaction.nonce, nonceBefore);
    } finally {
      await connection.close();
    }
  });

  it("가스가 모자라 실패한 트랜잭션도 채굴되고 reverted 영수증을 돌려준다", async () => {
    const { connection, publicClient, admin, address, issueData } = await setup();
    try {
      const outcome = await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(101n, 201n),
        gas: 30_000n,
      });
      assert.ok(outcome.mined);
      assert.equal(outcome.receipt.status, "reverted");
      assert.equal(outcome.receipt.logs.length, 0);
      assert.equal(outcome.receipt.gasUsed, 30_000n);
      assert.notEqual(outcome.nodeError, null);
    } finally {
      await connection.close();
    }
  });

  it("가스를 지정하지 않은 규칙 위배 호출은 추정 단계에서 막혀 채굴되지 않는다", async () => {
    const { connection, publicClient, admin, address, issueData } = await setup();
    try {
      await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(101n, 201n),
        gas: null,
      });
      const blockBefore = await publicClient.getBlockNumber();
      const nonceBefore = await publicClient.getTransactionCount({
        address: admin.account.address,
      });

      const outcome = await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(102n, 201n),
        gas: null,
      });
      assert.equal(outcome.mined, false);
      assert.equal(outcome.hash, null);
      assert.ok(outcome.nodeError?.includes("EquipmentHasActiveBadge"));
      assert.equal(await publicClient.getBlockNumber(), blockBefore);
      assert.equal(
        await publicClient.getTransactionCount({ address: admin.account.address }),
        nonceBefore,
      );
    } finally {
      await connection.close();
    }
  });

  it("기본 가스에 못 미치는 전송은 노드가 거부해 채굴되지 않는다", async () => {
    const { connection, publicClient, admin, address, issueData } = await setup();
    try {
      const blockBefore = await publicClient.getBlockNumber();
      const outcome = await sendAndLocate(publicClient, admin, {
        to: address,
        data: issueData(101n, 201n),
        gas: 21_000n,
      });
      assert.equal(outcome.mined, false);
      assert.equal(outcome.hash, null);
      assert.notEqual(outcome.nodeError, "");
      assert.equal(await publicClient.getBlockNumber(), blockBefore);
    } finally {
      await connection.close();
    }
  });
});
