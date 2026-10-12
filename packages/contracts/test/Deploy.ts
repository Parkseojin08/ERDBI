// 배포 스크립트 로직(scripts/deploy-core.ts) 테스트. 개발 2단계 완료 조건:
//   - 0번 계정의 첫 트랜잭션으로 배포하고 이어서 1번 계정을 관리자로 등록한다.
//   - 노드를 재시작한 뒤 같은 순서로 배포하면 컨트랙트 주소가 같다.
// 노드 연결마다 체인 상태가 따로이므로 새 연결 = 재시작한 노드다. 실제 `npm run node` 재시작은
// 별도로 두 번 배포해 확인한다(보고서의 실행 확인 표).
/* oxlint-disable typescript/no-floating-promises -- node:test의 describe·it은 Promise를 돌려주지만 러너가 완료를 기다린다 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { getAddress, getContractAddress } from "viem";
import { deployErbdiBadge } from "../scripts/deploy-core.ts";

describe("배포 스크립트 로직", async () => {
  it("0번 계정 nonce 0 주소에 배포되고 1번 계정만 관리자로 등록된다", async () => {
    const connection = await network.create();
    try {
      const { viem } = connection;
      const publicClient = await viem.getPublicClient();
      const [authority, admin, second, third] = await viem.getWalletClients();
      assert.ok(
        authority !== undefined &&
          admin !== undefined &&
          second !== undefined &&
          third !== undefined,
      );

      const result = await deployErbdiBadge(viem);

      // 배포가 0번 계정의 첫 트랜잭션(블록 1)이고, 관리자 등록이 두 번째(블록 2)다.
      assert.equal(result.deployBlockNumber, 1n);
      assert.equal(result.registerAdminBlockNumber, 2n);
      assert.equal(
        await publicClient.getTransactionCount({ address: authority.account.address }),
        2,
      );

      const expected = getContractAddress({ from: authority.account.address, nonce: 0n });
      assert.equal(result.address, expected.toLowerCase());
      assert.equal(result.authority, authority.account.address.toLowerCase());
      assert.equal(result.admin, admin.account.address.toLowerCase());

      const contract = await viem.getContractAt("ErbdiBadge", getAddress(result.address));
      assert.equal(await contract.read.isAdmin([admin.account.address]), true);
      assert.equal(await contract.read.isAdmin([authority.account.address]), false);
      assert.equal(await contract.read.isAdmin([second.account.address]), false);
      assert.equal(await contract.read.isAdmin([third.account.address]), false);
    } finally {
      await connection.close();
    }
  });

  it("노드를 다시 시작한(새 체인) 뒤 같은 순서로 배포하면 컨트랙트 주소가 같다", async () => {
    const first = await network.create();
    const second = await network.create();
    try {
      const firstResult = await deployErbdiBadge(first.viem);
      const secondResult = await deployErbdiBadge(second.viem);
      assert.equal(firstResult.address, secondResult.address);
      assert.equal(firstResult.authority, secondResult.authority);
      assert.equal(firstResult.admin, secondResult.admin);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it("첫 트랜잭션이 아니면 아무것도 보내지 않고 실패한다(주소가 달라지므로)", async () => {
    const connection = await network.create();
    try {
      const { viem } = connection;
      const publicClient = await viem.getPublicClient();
      const [authority] = await viem.getWalletClients();
      assert.ok(authority !== undefined);

      // 0번 계정이 다른 트랜잭션을 먼저 보냈다.
      await publicClient.waitForTransactionReceipt({
        hash: await authority.sendTransaction({ to: authority.account.address, value: 0n }),
      });

      await assert.rejects(deployErbdiBadge(viem), /nonce가 1이다/);
      assert.equal(
        await publicClient.getTransactionCount({ address: authority.account.address }),
        1,
      );
      // 이미 배포를 마친 노드에서 다시 실행해도 마찬가지다.
      const deployedNode = await network.create();
      try {
        await deployErbdiBadge(deployedNode.viem);
        await assert.rejects(deployErbdiBadge(deployedNode.viem), /nonce가 2이다/);
      } finally {
        await deployedNode.close();
      }
    } finally {
      await connection.close();
    }
  });
});
