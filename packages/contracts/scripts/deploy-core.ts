// 배포·초기 관리자 등록의 공통 로직 (개발자 실행: scripts/deploy.ts, 테스트: test/ErbdiBadge.ts).
// 스마트 계약 설계 4절, 이더리움 개발 네트워크 설계 5절:
//   1. 0번 계정(관리 권한)의 첫 트랜잭션으로 배포한다. 주소는 배포 계정과 nonce로 정해지므로
//      노드를 재시작하고 같은 순서로 배포하면 컨트랙트 주소가 같다.
//   2. 이어서 0번 계정이 1번 계정을 관리자로 등록한다.
// 이 코드는 개발자 실행 예외(배포·관리자 등록)이며 서비스 코드(API·수집기·웹)는 쓰지 않는다.
import type { HardhatViemHelpers } from "@nomicfoundation/hardhat-viem/types";
import { type Address, getContractAddress, type Hash, isAddress } from "viem";

export const CONTRACT_NAME = "ErbdiBadge";
export const EXPECTED_CHAIN_ID = 31337;

export interface DeployResult {
  /** 컨트랙트 주소 (소문자). 설정값 CONTRACT_ADDRESS에 쓴다. */
  address: Address;
  /** 배포 계정 = 관리 권한 (0번 계정, 소문자) */
  authority: Address;
  /** 초기 관리자 (1번 계정, 소문자) */
  admin: Address;
  deployTxHash: Hash;
  deployBlockNumber: bigint;
  registerAdminTxHash: Hash;
  registerAdminBlockNumber: bigint;
}

/** 주소를 소문자로 바꾼다. 서비스는 주소를 소문자로 저장·비교한다(공통 규칙). */
function toLowerAddress(address: Address): Address {
  const lowered = address.toLowerCase();
  if (!isAddress(lowered, { strict: false })) throw new Error(`주소 형식이 아니다: ${address}`);
  return lowered;
}

/**
 * 컨트랙트를 배포하고 1번 계정을 관리자로 등록한다.
 * 배포 계정의 nonce가 0이 아니면(첫 트랜잭션이 아니면) 주소가 달라지므로 아무것도 보내지 않고 실패한다.
 */
export async function deployErbdiBadge(viem: HardhatViemHelpers): Promise<DeployResult> {
  const publicClient = await viem.getPublicClient();
  const [authorityClient, adminClient] = await viem.getWalletClients();
  if (authorityClient === undefined || adminClient === undefined) {
    throw new Error("노드에 계정이 2개 이상 있어야 한다(0번 관리 권한, 1번 관리자).");
  }
  const authority = authorityClient.account.address;
  const admin = adminClient.account.address;

  const chainId = await publicClient.getChainId();
  if (chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(
      `체인 ID가 ${EXPECTED_CHAIN_ID}이 아니다: ${chainId}. 로컬 Hardhat 노드에만 배포한다.`,
    );
  }

  const nonce = await publicClient.getTransactionCount({ address: authority, blockTag: "pending" });
  if (nonce !== 0) {
    throw new Error(
      `배포 계정(0번 ${authority})의 nonce가 ${nonce}이다. 첫 트랜잭션으로 배포해야 주소가 고정된다. ` +
        "노드를 재시작한 뒤(npm run node) 다시 실행한다.",
    );
  }
  const expectedAddress = getContractAddress({ from: authority, nonce: 0n });

  // 1. 배포 (0번 계정의 첫 트랜잭션)
  const { contract, deploymentTransaction } = await viem.sendDeploymentTransaction(
    CONTRACT_NAME,
    [],
    { client: { public: publicClient, wallet: authorityClient } },
  );
  const deployReceipt = await publicClient.waitForTransactionReceipt({
    hash: deploymentTransaction.hash,
  });
  if (deployReceipt.status !== "success") {
    throw new Error(`배포 트랜잭션이 실패했다: ${deploymentTransaction.hash}`);
  }
  if (contract.address.toLowerCase() !== expectedAddress.toLowerCase()) {
    throw new Error(`배포 주소가 예상과 다르다: ${contract.address} (예상 ${expectedAddress})`);
  }
  const code = await publicClient.getCode({ address: contract.address });
  if (code === undefined || code === "0x") {
    throw new Error(`배포 주소에 코드가 없다: ${contract.address}`);
  }

  // 2. 1번 계정을 관리자로 등록 (0번 계정, 관리 권한)
  const registerAdminTxHash = await contract.write.registerAdmin([admin], {
    account: authorityClient.account,
  });
  const registerReceipt = await publicClient.waitForTransactionReceipt({
    hash: registerAdminTxHash,
  });
  if (registerReceipt.status !== "success") {
    throw new Error(`관리자 등록 트랜잭션이 실패했다: ${registerAdminTxHash}`);
  }
  if (!(await contract.read.isAdmin([admin]))) {
    throw new Error("관리자 등록 뒤에도 isAdmin이 거짓이다.");
  }

  return {
    address: toLowerAddress(contract.address),
    authority: toLowerAddress(authority),
    admin: toLowerAddress(admin),
    deployTxHash: deploymentTransaction.hash,
    deployBlockNumber: deployReceipt.blockNumber,
    registerAdminTxHash,
    registerAdminBlockNumber: registerReceipt.blockNumber,
  };
}
