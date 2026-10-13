// 이벤트 생성용 시험 스크립트 (개발자 실행, 서비스 코드 아님).
// 실행: 루트에서 `npm run contract:send-tx` (먼저 `npm run node`, 배포·관리자 등록까지 마친 상태).
//   환경 변수로 동작을 정한다:
//     SEND_TX_ACTION=issue|receive|return (필수)
//     issue:   SEND_TX_REQUEST_ID, SEND_TX_EQUIPMENT_ID, SEND_TX_RENTER_INDEX(기본 3),
//              SEND_TX_ADMIN_INDEX(기본 1, 호출 계정 = 관리자)
//     receive: SEND_TX_BADGE_ID, SEND_TX_RENTER_INDEX(기본 3, 호출 계정 = 그 배지의 대여자)
//     return:  SEND_TX_BADGE_ID, SEND_TX_ADMIN_INDEX(기본 1, 호출 계정 = 관리자)
//     SEND_TX_GAS(선택): 가스를 명시해 revert할 호출을 블록에 넣는다.
//       가스를 지정하지 않으면 노드가 추정 단계에서 revert를 막으므로(전송 없음)
//       실패 재현 때만 지정한다. 실패 트랜잭션은 status 0, 로그 0개다.
//   예: SEND_TX_ACTION=issue SEND_TX_REQUEST_ID=101 SEND_TX_EQUIPMENT_ID=201 npm run contract:send-tx
// 이 스크립트와 배포·관리자 등록 스크립트만 노드가 키를 가진 기본 계정으로
// eth_sendTransaction을 쓸 수 있다. 서비스 코드(수집기·shared)에는 쓰지 않는다.
// 컨트랙트 함수 호출자 규칙: 발급·반납은 관리자만(호출자가 대여자이면 실패),
// 수령은 대여자만, 같은 신청 재발급·유효 배지가 있는 장비 재발급은 실패한다.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { network } from "hardhat";
import { type Address, encodeFunctionData, isAddress } from "viem";
import { erbdiBadgeAbi } from "../src/index.ts";

for (const file of [join(import.meta.dirname, "..", "..", "..", ".env")]) {
  if (existsSync(file)) {
    loadEnvFile(file);
  }
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (value === undefined || value === "") {
    throw new Error(`${name}: 환경 변수가 없다`);
  }
  return value;
}

function optionalIndex(name: string, fallback: number): number {
  const value = process.env[name]?.trim();
  if (value === undefined || value === "") {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name}: 0 이상의 정수가 아니다`);
  }
  return Number(value);
}

function optionalId(name: string): bigint | null {
  const value = process.env[name]?.trim();
  if (value === undefined || value === "") {
    return null;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name}: 0 이상의 정수가 아니다`);
  }
  return BigInt(value);
}

try {
  const action = required("SEND_TX_ACTION");
  const contractAddress = required("CONTRACT_ADDRESS") as Address;
  if (!isAddress(contractAddress, { strict: false })) {
    throw new Error("CONTRACT_ADDRESS: 주소 형식이 아니다");
  }
  const gas = optionalId("SEND_TX_GAS");

  const connection = await network.create("localhost");
  try {
    const publicClient = await connection.viem.getPublicClient();
    const wallets = await connection.viem.getWalletClients();
    const walletAt = (index: number) => {
      const wallet = wallets[index];
      if (wallet === undefined) {
        throw new Error(`노드에 ${index}번 계정이 없다`);
      }
      return wallet;
    };

    let callerAddress = "";
    let data: Address | `0x${string}` | null = null;
    let label = "";
    if (action === "issue") {
      const requestId = optionalId("SEND_TX_REQUEST_ID");
      const equipmentId = optionalId("SEND_TX_EQUIPMENT_ID");
      if (requestId === null || equipmentId === null) {
        throw new Error("issue에는 SEND_TX_REQUEST_ID·SEND_TX_EQUIPMENT_ID가 필요하다");
      }
      const admin = walletAt(optionalIndex("SEND_TX_ADMIN_INDEX", 1));
      const renterAddress = walletAt(optionalIndex("SEND_TX_RENTER_INDEX", 3)).account.address;
      callerAddress = admin.account.address;
      data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "issueBadge",
        args: [requestId, equipmentId, renterAddress],
      });
      label = `issue (호출 ${callerAddress}, 대여자 ${renterAddress}, 신청 ${requestId}, 장비 ${equipmentId})`;
      const hash = await admin.sendTransaction({
        to: contractAddress,
        data,
        account: admin.account,
        ...(gas === null
          ? {}
          : { gas, maxFeePerGas: 10_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`동작 ${label}`);
      console.log(
        `  트랜잭션 ${hash} (블록 ${receipt.blockNumber}, 상태 ${receipt.status}, 로그 ${receipt.logs.length}개)`,
      );
    } else if (action === "receive") {
      const badgeId = optionalId("SEND_TX_BADGE_ID");
      if (badgeId === null) {
        throw new Error("receive에는 SEND_TX_BADGE_ID가 필요하다");
      }
      const renter = walletAt(optionalIndex("SEND_TX_RENTER_INDEX", 3));
      callerAddress = renter.account.address;
      data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "receiveBadge",
        args: [badgeId],
      });
      label = `receive (호출 ${callerAddress}, 배지 ${badgeId})`;
      const hash = await renter.sendTransaction({
        to: contractAddress,
        data,
        account: renter.account,
        ...(gas === null
          ? {}
          : { gas, maxFeePerGas: 10_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`동작 ${label}`);
      console.log(
        `  트랜잭션 ${hash} (블록 ${receipt.blockNumber}, 상태 ${receipt.status}, 로그 ${receipt.logs.length}개)`,
      );
    } else if (action === "return") {
      const badgeId = optionalId("SEND_TX_BADGE_ID");
      if (badgeId === null) {
        throw new Error("return에는 SEND_TX_BADGE_ID가 필요하다");
      }
      const admin = walletAt(optionalIndex("SEND_TX_ADMIN_INDEX", 1));
      callerAddress = admin.account.address;
      data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "returnBadge",
        args: [badgeId],
      });
      label = `return (호출 ${callerAddress}, 배지 ${badgeId})`;
      const hash = await admin.sendTransaction({
        to: contractAddress,
        data,
        account: admin.account,
        ...(gas === null
          ? {}
          : { gas, maxFeePerGas: 10_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`동작 ${label}`);
      console.log(
        `  트랜잭션 ${hash} (블록 ${receipt.blockNumber}, 상태 ${receipt.status}, 로그 ${receipt.logs.length}개)`,
      );
    } else {
      throw new Error(`SEND_TX_ACTION: issue·receive·return 중 하나가 아니다: ${action}`);
    }
  } finally {
    await connection.close();
  }
} catch (error) {
  console.error(`시험 전송 실패: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
