// ErbdiBadge 컨트랙트 테스트 (node:test + viem, hardhat-toolbox-viem). 개발 2단계 완료 조건 9개를 다룬다.
// 파일 이름에 .test를 붙이지 않는다(Vitest와 겹치지 않게, 구현 계획 4.2).
// 계정: 0번 관리 권한, 1번 관리자, 2번 추가 관리자, 3번부터 대여자(네트워크 설계 4절).
/* oxlint-disable typescript/no-floating-promises -- node:test의 describe·it은 Promise를 돌려주지만 러너가 완료를 기다린다 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { network } from "hardhat";
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  getAddress,
  getContract,
  type Hash,
  type Hex,
  isAddress,
  isHex,
  pad,
  parseEventLogs,
  toEventSelector,
  toFunctionSelector,
  toHex,
  zeroAddress,
} from "viem";
import { readAbiFromArtifact, renderAbiModule } from "../scripts/abi-module.ts";
import { deployErbdiBadge } from "../scripts/deploy-core.ts";
import { badgeStatus, erbdiBadgeAbi } from "../src/index.ts";

const { viem, networkHelpers } = await network.create();
const publicClient = await viem.getPublicClient();
const nodeAccounts = await viem.getWalletClients();

function wallet(index: number) {
  const client = nodeAccounts[index];
  if (client === undefined) throw new Error(`테스트 계정 ${index}번이 없다.`);
  return client;
}

/** 주소를 32바이트로 채운 소문자 topic 값(이벤트 로그의 indexed 주소 값). */
function topicOf(address: Address): Hex {
  const padded = pad(address).toLowerCase();
  if (!isHex(padded)) throw new Error(`topic 형식이 아니다: ${padded}`);
  return padded;
}

const authority = wallet(0);
const admin1 = wallet(1);
const admin2 = wallet(2);
const renterA = wallet(3);
const renterB = wallet(4);
const renterC = wallet(5);
const stranger = wallet(6);

// 지갑 클라이언트의 계정 주소는 소문자이고 viem이 해석한 값은 체크섬 형식이다. 비교는 체크섬 형식으로 맞춘다.
const authorityAddress = getAddress(authority.account.address);
const admin1Address = getAddress(admin1.account.address);
const admin2Address = getAddress(admin2.account.address);
const renterAAddress = getAddress(renterA.account.address);
const renterBAddress = getAddress(renterB.account.address);
const strangerAddress = getAddress(stranger.account.address);

// 신청·장비 식별자는 컨트랙트가 값 그대로 기록한다(스마트 계약 설계 3.1 발급 입력의 한계).
const REQ_1 = 101n;
const REQ_2 = 102n;
const REQ_3 = 103n;
const EQ_1 = 201n;
const EQ_2 = 202n;

/** 배포 직후 상태: 0번 배포, 1번(배포 스크립트와 같은 로직)·2번(추가) 관리자 등록. */
async function deployFixture() {
  const deployed = await deployErbdiBadge(viem);
  const contract = await viem.getContractAt("ErbdiBadge", deployed.address);
  await contract.write.registerAdmin([admin2Address], { account: authority.account });
  return { contract };
}

type Contract = Awaited<ReturnType<typeof deployFixture>>["contract"];
type WalletClient = typeof authority;

async function mined(hash: Hash) {
  return publicClient.waitForTransactionReceipt({ hash });
}

async function issue(
  contract: Contract,
  requestId: bigint,
  equipmentId: bigint,
  renter: Address,
  by: WalletClient = admin1,
): Promise<bigint> {
  await mined(
    await contract.write.issueBadge([requestId, equipmentId, renter], { account: by.account }),
  );
  return contract.read.badgeByRequest([requestId]);
}

async function receive(contract: Contract, badgeId: bigint, by: WalletClient): Promise<void> {
  await mined(await contract.write.receiveBadge([badgeId], { account: by.account }));
}

async function giveBack(contract: Contract, badgeId: bigint, by: WalletClient = admin1) {
  await mined(await contract.write.returnBadge([badgeId], { account: by.account }));
}

/** 수령 전 승인·대여 중·반납 상태의 배지를 하나씩 만든다. */
async function inEachStatus(contract: Contract) {
  const issued = await issue(contract, REQ_1, EQ_1, renterAAddress);
  const rented = await issue(contract, REQ_2, EQ_2, renterBAddress);
  await receive(contract, rented, renterB);
  const returned = await returnedBadge(contract, REQ_3, 203n, renterC);
  return [
    { status: "수령 전 승인", badgeId: issued, owner: renterA },
    { status: "대여 중", badgeId: rented, owner: renterB },
    { status: "반납", badgeId: returned, owner: renterC },
  ] as const;
}

/** 발급 → 수령 → 반납까지 진행해 반납 배지 1개를 만든다. */
async function returnedBadge(
  contract: Contract,
  requestId: bigint,
  equipmentId: bigint,
  renter: WalletClient,
) {
  const badgeId = await issue(contract, requestId, equipmentId, renter.account.address);
  await receive(contract, badgeId, renter);
  await giveBack(contract, badgeId);
  return badgeId;
}

/** test/OzMintProbe.sol(OpenZeppelin 5 ERC721 최소 래퍼)의 필요한 부분만 옮긴 ABI. */
const OZ_MINT_PROBE_ABI = [
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "error",
    name: "ERC721InvalidReceiver",
    inputs: [{ name: "receiver", type: "address" }],
  },
] as const;

/**
 * 실패한 트랜잭션도 블록에 담기는 별도 노드 연결(throwOnTransactionFailures 끔)에 배포한다.
 * 실제 `hardhat node`처럼 실패 트랜잭션이 status 0, 로그 0개로 남는지 확인할 때 쓴다(수집기 문서 8절).
 */
async function deployOnLenientNode() {
  const connection = await network.create({ override: { throwOnTransactionFailures: false } });
  const deployed = await deployErbdiBadge(connection.viem);
  const contract = await connection.viem.getContractAt("ErbdiBadge", deployed.address);
  const client = await connection.viem.getPublicClient();
  const wallets = await connection.viem.getWalletClients();
  return { connection, contract, client, wallets };
}

describe("ErbdiBadge", async () => {
  describe("배포와 초기 상태", () => {
    it("배포 계정이 관리 권한이고 1번·2번이 관리자, 0번·대여자는 관리자가 아니다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      assert.equal(await contract.read.isAdmin([admin1Address]), true);
      assert.equal(await contract.read.isAdmin([admin2Address]), true);
      assert.equal(await contract.read.isAdmin([authorityAddress]), false);
      assert.equal(await contract.read.isAdmin([renterAAddress]), false);
      // 관리 권한은 registerAdmin을 호출할 수 있는 유일한 계정이다.
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.registerAdmin([strangerAddress], { account: admin1.account }),
        contract,
        "NotAuthority",
        [admin1Address],
      );
    });

    it("배지 식별자는 1부터 순번으로 생성한다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      assert.equal(await issue(contract, REQ_1, EQ_1, renterAAddress), 1n);
      assert.equal(await issue(contract, REQ_2, EQ_2, renterBAddress), 2n);
      // 신청 식별자를 배지 식별자로 쓰지 않는다(스마트 계약 설계 3절).
      assert.equal(await contract.read.badgeByRequest([REQ_1]), 1n);
      assert.equal(await contract.read.badgeByRequest([REQ_2]), 2n);
    });
  });

  describe("발급", () => {
    it("성공: 수령 전 승인 상태로 기록하고 장비별 유효 배지·신청별 배지를 설정한다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);

      assert.equal(badgeId, 1n);
      const badge = await contract.read.getBadge([badgeId]);
      assert.equal(badge.requestId, REQ_1);
      assert.equal(badge.equipmentId, EQ_1);
      assert.equal(badge.renter, renterAAddress);
      assert.equal(badge.status, badgeStatus.Issued);
      assert.equal(await contract.read.ownerOf([badgeId]), renterAAddress);
      assert.equal(await contract.read.balanceOf([renterAAddress]), 1n);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), badgeId);
      assert.equal(await contract.read.badgeByRequest([REQ_1]), badgeId);
    });

    it("실패 1/5 관리자 아님: 대여자·관리 권한·제3자 모두 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const caller of [renterA, authority, stranger]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.issueBadge([REQ_1, EQ_1, renterBAddress], { account: caller.account }),
          contract,
          "NotAdmin",
          [caller.account.address],
        );
      }
      assert.equal(await contract.read.badgeByRequest([REQ_1]), 0n);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), 0n);
    });

    it("성공 2/5 호출자 = 대여자: 관리자가 자기 신청에 배지를 발급할 수 있다(2026-10-14 결정)", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      // 관리자 1번이 자기 신청(대여자 = 호출자)으로 발급한다.
      const badgeId = await issue(contract, REQ_1, EQ_1, admin1Address, admin1);
      assert.equal(badgeId, 1n);
      const badge = await contract.read.getBadge([badgeId]);
      assert.equal(getAddress(badge.renter), admin1Address);
      assert.equal(badge.status, badgeStatus.Issued);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), badgeId);
      assert.equal(await contract.read.balanceOf([admin1Address]), 1n);
      assert.equal(getAddress(await contract.read.ownerOf([badgeId])), admin1Address);
      // 자기 배지를 수령하면 대여 중이 된다(수령은 대여자 본인만 한다).
      await receive(contract, badgeId, admin1);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Rented);
    });

    it("실패 3/5 대여자 주소 0: 직접 검사한 이유(ZeroRenterAddress)로 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomError(
        contract.write.issueBadge([REQ_1, EQ_1, zeroAddress], { account: admin1.account }),
        contract,
        "ZeroRenterAddress",
      );
    });

    it("실패 4/5 같은 신청 재발급: 수령 전 승인·반납 뒤 모두 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);

      // 수령 전 승인 상태
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_1, EQ_2, renterBAddress], { account: admin1.account }),
        contract,
        "RequestAlreadyIssued",
        [REQ_1, badgeId],
      );

      // 반납 뒤에도 신청별 배지가 남아 같은 신청의 재발급을 막는다(스마트 계약 설계 6절).
      await receive(contract, badgeId, renterA);
      await giveBack(contract, badgeId);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_1, EQ_2, renterBAddress], { account: admin1.account }),
        contract,
        "RequestAlreadyIssued",
        [REQ_1, badgeId],
      );
      assert.equal(await contract.read.badgeByRequest([REQ_1]), badgeId);
    });

    it("실패 5/5 장비에 유효 배지: 수령 전 승인·대여 중 모두 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);

      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_2, EQ_1, renterBAddress], { account: admin1.account }),
        contract,
        "EquipmentHasActiveBadge",
        [EQ_1, badgeId],
      );

      await receive(contract, badgeId, renterA);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_2, EQ_1, renterBAddress], { account: admin1.account }),
        contract,
        "EquipmentHasActiveBadge",
        [EQ_1, badgeId],
      );
      // 거부된 신청은 기록되지 않는다.
      assert.equal(await contract.read.badgeByRequest([REQ_2]), 0n);
    });

    it("서로 다른 장비는 동시에 유효 배지를 가질 수 있다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const a = await issue(contract, REQ_1, EQ_1, renterAAddress);
      const b = await issue(contract, REQ_2, EQ_2, renterAAddress);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), a);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_2]), b);
      assert.equal(await contract.read.balanceOf([renterAAddress]), 2n);
    });
  });

  describe("수령", () => {
    it("성공: 대여자가 수령하면 대여 중으로 바뀌고 장비별 유효 배지는 유지된다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      await receive(contract, badgeId, renterA);

      const badge = await contract.read.getBadge([badgeId]);
      assert.equal(badge.status, badgeStatus.Rented);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), badgeId);
    });

    it("실패 1/3 배지 없음", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.receiveBadge([999n], { account: renterA.account }),
        contract,
        "BadgeNotFound",
        [999n],
      );
      // 배지 식별자 0도 "없음"이다.
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.receiveBadge([0n], { account: renterA.account }),
        contract,
        "BadgeNotFound",
        [0n],
      );
    });

    it("실패 2/3 대여자 아님: 다른 대여자·발급한 관리자·관리 권한 모두 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      for (const caller of [renterB, admin1, authority]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.receiveBadge([badgeId], { account: caller.account }),
          contract,
          "NotRenter",
          [caller.account.address, badgeId],
        );
      }
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Issued);
    });

    it("실패 3/3 수령 전 승인 아님: 이미 수령·이미 반납", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      await receive(contract, badgeId, renterA);

      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.receiveBadge([badgeId], { account: renterA.account }),
        contract,
        "BadgeNotAwaitingReceipt",
        [badgeId, badgeStatus.Rented],
      );

      await giveBack(contract, badgeId);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.receiveBadge([badgeId], { account: renterA.account }),
        contract,
        "BadgeNotAwaitingReceipt",
        [badgeId, badgeStatus.Returned],
      );
    });
  });

  describe("반납", () => {
    it("성공: 반납으로 바뀌고 장비별 유효 배지만 해제된다(신청별 배지·보유자는 유지)", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      await receive(contract, badgeId, renterA);
      await giveBack(contract, badgeId);

      const badge = await contract.read.getBadge([badgeId]);
      assert.equal(badge.status, badgeStatus.Returned);
      assert.equal(badge.renter, renterAAddress);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), 0n);
      assert.equal(await contract.read.badgeByRequest([REQ_1]), badgeId);
      // 반납 후에도 배지를 이력으로 보유한다(원문 1.3).
      assert.equal(await contract.read.ownerOf([badgeId]), renterAAddress);
      assert.equal(await contract.read.balanceOf([renterAAddress]), 1n);
    });

    it("반납 확인은 관리자 누구나 한다(발급한 관리자와 달라도 된다)", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress, admin1);
      await receive(contract, badgeId, renterA);
      await giveBack(contract, badgeId, admin2);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Returned);
    });

    it("실패 1/4 배지 없음", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.returnBadge([999n], { account: admin1.account }),
        contract,
        "BadgeNotFound",
        [999n],
      );
    });

    it("실패 2/4 관리자 아님: 대여자 본인·관리 권한·제3자 모두 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      await receive(contract, badgeId, renterA);
      for (const caller of [renterA, authority, stranger]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.returnBadge([badgeId], { account: caller.account }),
          contract,
          "NotAdmin",
          [caller.account.address],
        );
      }
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Rented);
    });

    it("실패 3/4 호출자 = 대여자: 관리자가 자기 배지를 반납할 수 없다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      // 관리자 1번이 대여자인 배지(2번 관리자가 발급)
      const badgeId = await issue(contract, REQ_1, EQ_1, admin1Address, admin2);
      await receive(contract, badgeId, admin1);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.returnBadge([badgeId], { account: admin1.account }),
        contract,
        "CallerIsRenter",
        [admin1Address],
      );
      // 다른 관리자는 반납할 수 있다.
      await giveBack(contract, badgeId, admin2);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Returned);
    });

    it("실패 4/4 대여 중 아님: 수령 전 승인(회수 없음)·이미 반납", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);

      // 수령 전 승인에서 반납으로 가는 경로는 없다(발급 후 수령 전 회수 없음).
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.returnBadge([badgeId], { account: admin1.account }),
        contract,
        "BadgeNotRented",
        [badgeId, badgeStatus.Issued],
      );

      await receive(contract, badgeId, renterA);
      await giveBack(contract, badgeId);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.returnBadge([badgeId], { account: admin1.account }),
        contract,
        "BadgeNotRented",
        [badgeId, badgeStatus.Returned],
      );
    });
  });

  describe("관리자 등록·해제", () => {
    it("등록 성공: 이벤트를 내고 새 관리자가 발급할 수 있다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.emitWithArgs(
        contract.write.registerAdmin([strangerAddress], { account: authority.account }),
        contract,
        "AdminRegistered",
        [strangerAddress],
      );
      assert.equal(await contract.read.isAdmin([strangerAddress]), true);
      assert.equal(await issue(contract, REQ_1, EQ_1, renterAAddress, stranger), 1n);
    });

    it("등록 실패 1/4 관리 권한 아님: 관리자도 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const caller of [admin1, renterA, stranger]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.registerAdmin([strangerAddress], { account: caller.account }),
          contract,
          "NotAuthority",
          [caller.account.address],
        );
      }
      assert.equal(await contract.read.isAdmin([strangerAddress]), false);
    });

    it("등록 실패 2/4 관리 권한 주소 등록", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.registerAdmin([authorityAddress], { account: authority.account }),
        contract,
        "AuthorityCannotBeAdmin",
        [authorityAddress],
      );
      assert.equal(await contract.read.isAdmin([authorityAddress]), false);
    });

    it("등록 실패 3/4 0 주소", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomError(
        contract.write.registerAdmin([zeroAddress], { account: authority.account }),
        contract,
        "ZeroAdminAddress",
      );
    });

    it("등록 실패 4/4 이미 관리자", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.registerAdmin([admin1Address], { account: authority.account }),
        contract,
        "AlreadyAdmin",
        [admin1Address],
      );
    });

    it("해제 성공: 이벤트를 내고, 해제된 관리자는 발급·반납할 수 없지만 발급한 배지는 유지된다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress, admin1);
      await receive(contract, badgeId, renterA);

      await viem.assertions.emitWithArgs(
        contract.write.revokeAdmin([admin1Address], { account: authority.account }),
        contract,
        "AdminRevoked",
        [admin1Address],
      );
      assert.equal(await contract.read.isAdmin([admin1Address]), false);

      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_2, EQ_2, renterBAddress], { account: admin1.account }),
        contract,
        "NotAdmin",
        [admin1Address],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.returnBadge([badgeId], { account: admin1.account }),
        contract,
        "NotAdmin",
        [admin1Address],
      );

      // 해제 후 배지 유지: 상태·보유자는 그대로이고 다른 관리자가 반납할 수 있다.
      const badge = await contract.read.getBadge([badgeId]);
      assert.equal(badge.status, badgeStatus.Rented);
      assert.equal(badge.renter, renterAAddress);
      await giveBack(contract, badgeId, admin2);
    });

    it("해제 실패 1/2 관리 권한 아님: 관리자 본인도 거부", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const caller of [admin1, admin2, stranger]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.revokeAdmin([admin2Address], { account: caller.account }),
          contract,
          "NotAuthority",
          [caller.account.address],
        );
      }
      assert.equal(await contract.read.isAdmin([admin2Address]), true);
    });

    it("해제 실패 2/2 관리자 아님: 관리 권한 주소·미등록 주소·이미 해제된 주소", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const target of [authorityAddress, strangerAddress, zeroAddress]) {
        await viem.assertions.revertWithCustomErrorWithArgs(
          contract.write.revokeAdmin([target], { account: authority.account }),
          contract,
          "AdminNotRegistered",
          [target],
        );
      }
      await mined(
        await contract.write.revokeAdmin([admin2Address], { account: authority.account }),
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.revokeAdmin([admin2Address], { account: authority.account }),
        contract,
        "AdminNotRegistered",
        [admin2Address],
      );
    });

    it("해제한 관리자는 다시 등록할 수 있다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await mined(
        await contract.write.revokeAdmin([admin2Address], { account: authority.account }),
      );
      await mined(
        await contract.write.registerAdmin([admin2Address], { account: authority.account }),
      );
      assert.equal(await contract.read.isAdmin([admin2Address]), true);
    });
  });

  describe("전송·위임은 항상 실패하고 locked는 참이다", () => {
    it("transferFrom·safeTransferFrom(2종)은 보유자·관리자·제3자 누구든 TransferNotAllowed", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const { badgeId, owner } of await inEachStatus(contract)) {
        for (const caller of [owner, admin1, authority, stranger]) {
          const from = owner.account.address;
          const to = strangerAddress;
          const options = { account: caller.account };
          await viem.assertions.revertWithCustomError(
            contract.write.transferFrom([from, to, badgeId], options),
            contract,
            "TransferNotAllowed",
          );
          await viem.assertions.revertWithCustomError(
            contract.write.safeTransferFrom([from, to, badgeId], options),
            contract,
            "TransferNotAllowed",
          );
          await viem.assertions.revertWithCustomError(
            contract.write.safeTransferFrom([from, to, badgeId, "0x1234"], options),
            contract,
            "TransferNotAllowed",
          );
        }
        // 전송은 일어나지 않았다.
        assert.equal(await contract.read.ownerOf([badgeId]), getAddress(owner.account.address));
      }
    });

    it("approve·setApprovalForAll은 누구든 ApprovalNotAllowed, 위임 조회는 항상 비어 있다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const { badgeId, owner } of await inEachStatus(contract)) {
        for (const caller of [owner, admin1, authority, stranger]) {
          const options = { account: caller.account };
          await viem.assertions.revertWithCustomError(
            contract.write.approve([strangerAddress, badgeId], options),
            contract,
            "ApprovalNotAllowed",
          );
          await viem.assertions.revertWithCustomError(
            contract.write.setApprovalForAll([strangerAddress, true], options),
            contract,
            "ApprovalNotAllowed",
          );
          await viem.assertions.revertWithCustomError(
            contract.write.setApprovalForAll([strangerAddress, false], options),
            contract,
            "ApprovalNotAllowed",
          );
        }
        assert.equal(await contract.read.getApproved([badgeId]), zeroAddress);
        assert.equal(
          await contract.read.isApprovedForAll([owner.account.address, strangerAddress]),
          false,
        );
      }
    });

    it("locked는 존재하는 배지에 대해 어느 상태에서나 참이다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      for (const { badgeId } of await inEachStatus(contract)) {
        assert.equal(await contract.read.locked([badgeId]), true);
      }
    });

    it("없는 배지의 locked·ownerOf·getApproved는 ERC-6093 에러 ERC721NonexistentToken으로 되돌린다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.locked([77n]),
        contract,
        "ERC721NonexistentToken",
        [77n],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.ownerOf([77n]),
        contract,
        "ERC721NonexistentToken",
        [77n],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.getApproved([77n]),
        contract,
        "ERC721NonexistentToken",
        [77n],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.balanceOf([zeroAddress]),
        contract,
        "ERC721InvalidOwner",
        [zeroAddress],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.getBadge([77n]),
        contract,
        "BadgeNotFound",
        [77n],
      );
    });
  });

  describe("반납 후 재신청", () => {
    it("반납 후 같은 장비의 새 신청은 발급되고, 같은 신청은 다른 장비로도 재발급되지 않는다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const first = await returnedBadge(contract, REQ_1, EQ_1, renterA);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), 0n);

      // 같은 장비의 새 신청: 발급 가능
      const second = await issue(contract, REQ_2, EQ_1, renterBAddress);
      assert.equal(second, first + 1n);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), second);

      // 같은 신청: 재발급 불가(장비가 달라도, 이미 반납한 신청이어도)
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_1, EQ_2, renterAAddress], { account: admin1.account }),
        contract,
        "RequestAlreadyIssued",
        [REQ_1, first],
      );
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.write.issueBadge([REQ_1, EQ_1, renterAAddress], { account: admin1.account }),
        contract,
        "RequestAlreadyIssued",
        [REQ_1, first],
      );

      // 이전 배지는 반납 상태로 남는다.
      assert.equal((await contract.read.getBadge([first])).status, badgeStatus.Returned);
      assert.equal(await contract.read.badgeByRequest([REQ_1]), first);
    });

    it("반납된 배지는 다시 수령·반납할 수 없다(재사용은 상태 전환 제한으로 막는다)", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await returnedBadge(contract, REQ_1, EQ_1, renterA);
      await viem.assertions.revertWithCustomError(
        contract.write.receiveBadge([badgeId], { account: renterA.account }),
        contract,
        "BadgeNotAwaitingReceipt",
      );
      await viem.assertions.revertWithCustomError(
        contract.write.returnBadge([badgeId], { account: admin1.account }),
        contract,
        "BadgeNotRented",
      );
    });
  });

  describe("이벤트 (수집기 문서 3.2)", () => {
    // 수집기 문서 3.2 표와 9.3의 indexed 구성: 배지 식별자가 첫 indexed, 시각 값 없음.
    const COLLECTOR_EVENTS = {
      BadgeIssued: [
        { name: "badgeId", type: "uint256", indexed: true },
        { name: "requestId", type: "uint256", indexed: false },
        { name: "equipmentId", type: "uint256", indexed: false },
        { name: "renter", type: "address", indexed: true },
        { name: "admin", type: "address", indexed: true },
      ],
      BadgeReceived: [
        { name: "badgeId", type: "uint256", indexed: true },
        { name: "renter", type: "address", indexed: true },
      ],
      BadgeReturned: [
        { name: "badgeId", type: "uint256", indexed: true },
        { name: "admin", type: "address", indexed: true },
      ],
    } as const;

    it("ABI의 발급·수령·반납 이벤트 값·타입·indexed 위치가 수집기 문서 3.2와 같다", () => {
      for (const [eventName, expectedInputs] of Object.entries(COLLECTOR_EVENTS)) {
        const events = erbdiBadgeAbi.filter(
          (item) => item.type === "event" && item.name === eventName,
        );
        assert.equal(events.length, 1, `${eventName} 이벤트는 정확히 1개`);
        const actual = events[0];
        assert.ok(actual !== undefined && actual.type === "event");
        assert.deepEqual(
          actual.inputs.map(({ name, type, indexed }) => ({ name, type, indexed })),
          expectedInputs,
        );
        // 배지 식별자가 첫 번째 indexed 값이다.
        const firstIndexed = actual.inputs.find((input) => input.indexed);
        assert.equal(firstIndexed?.name, "badgeId");
        // 시각 값이 없다(시각은 블록 시각을 쓴다).
        for (const input of actual.inputs) {
          assert.doesNotMatch(input.name, /time|timestamp|date|at$/i);
        }
        // indexed는 최대 3개다.
        assert.ok(actual.inputs.filter((input) => input.indexed).length <= 3);
      }
    });

    it("발급 로그: topic0 = 서명, topic1 = 배지, topic2 = 대여자, topic3 = 관리자, data = 신청·장비", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const hash = await contract.write.issueBadge([REQ_1, EQ_1, renterAAddress], {
        account: admin1.account,
      });
      const receipt = await mined(hash);
      assert.equal(receipt.status, "success");

      // 발급 때 표준 로그(Transfer, Locked)가 함께 남고 BadgeIssued가 1개다.
      const names = parseEventLogs({ abi: erbdiBadgeAbi, logs: receipt.logs }).map(
        (log) => log.eventName,
      );
      assert.deepEqual(names, ["Transfer", "Locked", "BadgeIssued"]);

      const log = receipt.logs.find(
        (item) =>
          item.topics[0] ===
          toEventSelector("BadgeIssued(uint256,uint256,uint256,address,address)"),
      );
      assert.ok(log !== undefined, "BadgeIssued 로그가 있다");
      assert.equal(log.address.toLowerCase(), contract.address.toLowerCase());
      assert.equal(log.topics.length, 4);
      assert.equal(log.topics[1], pad(toHex(1n)));
      assert.equal(log.topics[2], topicOf(renterAAddress));
      assert.equal(log.topics[3], topicOf(admin1Address));
      assert.equal(log.data, `0x${pad(toHex(REQ_1)).slice(2)}${pad(toHex(EQ_1)).slice(2)}`);

      const [decoded] = parseEventLogs({
        abi: erbdiBadgeAbi,
        eventName: "BadgeIssued",
        logs: receipt.logs,
      });
      assert.deepEqual(decoded?.args, {
        badgeId: 1n,
        requestId: REQ_1,
        equipmentId: EQ_1,
        renter: renterAAddress,
        admin: admin1Address,
      });
    });

    it("수령 로그: topic1 = 배지, topic2 = 대여자(서명자), data 없음, 다른 로그 없음", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      const receipt = await mined(
        await contract.write.receiveBadge([badgeId], { account: renterA.account }),
      );

      assert.equal(receipt.logs.length, 1);
      const [log] = receipt.logs;
      assert.equal(log?.topics[0], toEventSelector("BadgeReceived(uint256,address)"));
      assert.equal(log?.topics.length, 3);
      assert.equal(log?.topics[1], pad(toHex(badgeId)));
      assert.equal(log?.topics[2], topicOf(renterAAddress));
      assert.equal(log?.data, "0x");

      const [decoded] = parseEventLogs({ abi: erbdiBadgeAbi, logs: receipt.logs });
      assert.equal(decoded?.eventName, "BadgeReceived");
      assert.deepEqual(decoded?.args, { badgeId, renter: renterAAddress });
    });

    it("반납 로그: topic1 = 배지, topic2 = 관리자(서명자), data 없음, 다른 로그 없음", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      await receive(contract, badgeId, renterA);
      const receipt = await mined(
        await contract.write.returnBadge([badgeId], { account: admin2.account }),
      );

      assert.equal(receipt.logs.length, 1);
      const [log] = receipt.logs;
      assert.equal(log?.topics[0], toEventSelector("BadgeReturned(uint256,address)"));
      assert.equal(log?.topics.length, 3);
      assert.equal(log?.topics[1], pad(toHex(badgeId)));
      assert.equal(log?.topics[2], topicOf(admin2Address));
      assert.equal(log?.data, "0x");

      const [decoded] = parseEventLogs({ abi: erbdiBadgeAbi, logs: receipt.logs });
      assert.equal(decoded?.eventName, "BadgeReturned");
      assert.deepEqual(decoded?.args, { badgeId, admin: admin2Address });
    });

    it("관리자 등록·해제 이벤트는 관리자 주소만 담는다", () => {
      for (const eventName of ["AdminRegistered", "AdminRevoked"]) {
        const event = erbdiBadgeAbi.find(
          (item) => item.type === "event" && item.name === eventName,
        );
        assert.ok(event !== undefined && event.type === "event");
        assert.deepEqual(
          event.inputs.map(({ name, type, indexed }) => ({ name, type, indexed })),
          [{ name: "admin", type: "address", indexed: true }],
        );
      }
    });

    it("실패한 전환은 블록에 status 0, 로그 0개로 남고 이벤트·상태를 바꾸지 않는다", async () => {
      const { connection, contract, client, wallets } = await deployOnLenientNode();
      try {
        const nonAdmin = wallets[6];
        const renter = wallets[3];
        assert.ok(nonAdmin !== undefined && renter !== undefined);
        const hash = await contract.write.issueBadge(
          [REQ_1, EQ_1, getAddress(renter.account.address)],
          { account: nonAdmin.account, gas: 300_000n },
        );
        const receipt = await client.waitForTransactionReceipt({ hash });
        assert.equal(receipt.status, "reverted");
        assert.equal(receipt.logs.length, 0);
        assert.equal(await contract.read.badgeByRequest([REQ_1]), 0n);
      } finally {
        await connection.close();
      }
    });
  });

  describe("0 주소 발급 거부의 실제 실패 이유", () => {
    it("ErbdiBadge는 ZeroRenterAddress로 거부하고, 라이브러리 ERC721 mint의 이유(ERC721InvalidReceiver)와 구분된다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);

      // 1. 실제 컨트랙트: 직접 검사한 이유. 라이브러리 에러가 아니다.
      await viem.assertions.revertWithCustomError(
        contract.write.issueBadge([REQ_1, EQ_1, zeroAddress], { account: admin1.account }),
        contract,
        "ZeroRenterAddress",
      );
      // 같은 호출을 시뮬레이션해 ABI로 해석한 이유와 선택자를 확인한다.
      const reverted = await publicClient
        .simulateContract({
          address: contract.address,
          abi: erbdiBadgeAbi,
          functionName: "issueBadge",
          args: [REQ_1, EQ_1, zeroAddress],
          account: admin1Address,
        })
        .then(
          () => undefined,
          (error: unknown) =>
            error instanceof BaseError
              ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
              : undefined,
        );
      assert.ok(reverted instanceof ContractFunctionRevertedError, "revert로 실패한다");
      assert.equal(reverted.data?.errorName, "ZeroRenterAddress");
      assert.equal(reverted.raw, toFunctionSelector("ZeroRenterAddress()"));
      assert.notEqual(reverted.data?.errorName, "ERC721InvalidReceiver");

      // 노드가 실패 트랜잭션을 블록에 담는 환경에서도 status 0, 로그 0개이고 아무것도 기록되지 않는다.
      const lenient = await deployOnLenientNode();
      try {
        const lenientAdmin = lenient.wallets[1];
        assert.ok(lenientAdmin !== undefined);
        const failedHash = await lenient.contract.write.issueBadge([REQ_1, EQ_1, zeroAddress], {
          account: lenientAdmin.account,
          gas: 300_000n,
        });
        const failedReceipt = await lenient.client.waitForTransactionReceipt({ hash: failedHash });
        assert.equal(failedReceipt.status, "reverted");
        assert.equal(failedReceipt.logs.length, 0);
        assert.equal(await lenient.contract.read.badgeByRequest([REQ_1]), 0n);
      } finally {
        await lenient.connection.close();
      }

      // 2. 라이브러리(OpenZeppelin 5 ERC721)의 _mint(address(0))는 다른 이유를 낸다.
      // 시험 전용 컨트랙트는 타입 선언이 만들어지지 않으므로 필요한 ABI만 직접 둔다.
      const deployedProbe = await viem.deployContract("OzMintProbe");
      const probe = getContract({
        abi: OZ_MINT_PROBE_ABI,
        address: deployedProbe.address,
        client: { public: publicClient, wallet: admin1 },
      });
      await viem.assertions.revertWithCustomErrorWithArgs(
        probe.write.mint([zeroAddress, 1n]),
        probe,
        "ERC721InvalidReceiver",
        [zeroAddress],
      );

      // 3. 실패한 발급은 아무것도 남기지 않고 순번도 쓰지 않는다.
      assert.equal(await contract.read.badgeByRequest([REQ_1]), 0n);
      assert.equal(await contract.read.activeBadgeByEquipment([EQ_1]), 0n);
      await viem.assertions.revertWithCustomErrorWithArgs(
        contract.read.getBadge([1n]),
        contract,
        "BadgeNotFound",
        [1n],
      );
      assert.equal(await issue(contract, REQ_1, EQ_1, renterAAddress), 1n);
    });
  });

  describe("ABI 표면", () => {
    const EXPECTED_FUNCTIONS = {
      // 쓰기 5개 (스마트 계약 설계 3.1)
      issueBadge: "nonpayable",
      receiveBadge: "nonpayable",
      returnBadge: "nonpayable",
      registerAdmin: "nonpayable",
      revokeAdmin: "nonpayable",
      // 조회 4개 (스마트 계약 설계 3.1)
      getBadge: "view",
      isAdmin: "view",
      activeBadgeByEquipment: "view",
      badgeByRequest: "view",
      // ERC-721·ERC-5192 표준 (3.1: 표준 조회 함수는 표준대로)
      balanceOf: "view",
      ownerOf: "view",
      getApproved: "view",
      isApprovedForAll: "pure",
      locked: "view",
      supportsInterface: "view",
      approve: "nonpayable",
      setApprovalForAll: "nonpayable",
      transferFrom: "nonpayable",
      safeTransferFrom: "nonpayable",
    } as const;

    it("함수 목록이 설계와 정확히 같다: 쓰기 5·조회 4·표준만, 소각·tokenURI·소유권 이전 없음", () => {
      const actual: Record<string, string> = {};
      for (const item of erbdiBadgeAbi) {
        if (item.type === "function") actual[item.name] = item.stateMutability;
      }
      assert.deepEqual(actual, EXPECTED_FUNCTIONS);
      for (const forbidden of [
        "tokenURI",
        "name",
        "symbol",
        "burn",
        "owner",
        "transferOwnership",
        "renounceOwnership",
        "authority",
      ]) {
        assert.equal(forbidden in actual, false, `${forbidden}는 없다`);
      }
      const itemTypes = new Set<string>(erbdiBadgeAbi.map((item) => item.type));
      assert.equal(
        itemTypes.has("receive") || itemTypes.has("fallback"),
        false,
        "ETH를 받지 않는다",
      );
    });

    it("쓰기 함수 5개와 조회 함수 4개의 이름·입력이 확정된 형태다", () => {
      const signatures = erbdiBadgeAbi
        .filter((item) => item.type === "function")
        .filter((item) =>
          [
            "issueBadge",
            "receiveBadge",
            "returnBadge",
            "registerAdmin",
            "revokeAdmin",
            "getBadge",
            "isAdmin",
            "activeBadgeByEquipment",
            "badgeByRequest",
          ].includes(item.name),
        )
        .map((item) => `${item.name}(${item.inputs.map((i) => `${i.type} ${i.name}`).join(", ")})`)
        .toSorted();
      assert.deepEqual(signatures, [
        "activeBadgeByEquipment(uint256 equipmentId)",
        "badgeByRequest(uint256 requestId)",
        "getBadge(uint256 badgeId)",
        "isAdmin(address account)",
        "issueBadge(uint256 requestId, uint256 equipmentId, address renter)",
        "receiveBadge(uint256 badgeId)",
        "registerAdmin(address account)",
        "returnBadge(uint256 badgeId)",
        "revokeAdmin(address account)",
      ]);
    });

    it("ERC-165: ERC-721·ERC-5192·ERC-165는 참이고 ERC-721 Metadata는 아니다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      assert.equal(await contract.read.supportsInterface(["0x80ac58cd"]), true); // IERC721
      assert.equal(await contract.read.supportsInterface(["0xb45a3c0e"]), true); // IERC5192
      assert.equal(await contract.read.supportsInterface(["0x01ffc9a7"]), true); // IERC165
      assert.equal(await contract.read.supportsInterface(["0x5b5e139f"]), false); // IERC721Metadata
      assert.equal(await contract.read.supportsInterface(["0xffffffff"]), false);
      assert.equal(toFunctionSelector("locked(uint256)"), "0xb45a3c0e");
    });

    it("내보낸 src/abi.ts는 컴파일 결과와 같다(ABI 고정)", async () => {
      const artifactUrl = new URL(
        "../artifacts/contracts/ErbdiBadge.sol/ErbdiBadge.json",
        import.meta.url,
      );
      const generated = renderAbiModule(await readAbiFromArtifact(artifactUrl));
      const committed = await readFile(new URL("../src/abi.ts", import.meta.url), "utf8");
      assert.equal(
        committed,
        generated,
        "src/abi.ts가 오래되었다. `npm run contract:abi`로 다시 만든다.",
      );
    });

    it("배지 상태 값 내보내기는 컨트랙트의 enum 순서와 같다", async () => {
      const { contract } = await networkHelpers.loadFixture(deployFixture);
      assert.deepEqual(badgeStatus, { None: 0, Issued: 1, Rented: 2, Returned: 3 });
      const badgeId = await issue(contract, REQ_1, EQ_1, renterAAddress);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Issued);
      await receive(contract, badgeId, renterA);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Rented);
      await giveBack(contract, badgeId);
      assert.equal((await contract.read.getBadge([badgeId])).status, badgeStatus.Returned);
    });
  });

  it("체크섬 주소와 소문자 주소 입력이 같은 대상을 가리킨다", async () => {
    const { contract } = await networkHelpers.loadFixture(deployFixture);
    const lowered = admin1Address.toLowerCase();
    assert.ok(isAddress(lowered, { strict: false }));
    assert.notEqual(lowered, admin1Address);
    assert.equal(await contract.read.isAdmin([lowered]), true);
    assert.equal(getAddress(admin1Address.toLowerCase()), admin1Address);
  });
});
