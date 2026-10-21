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
//       실패 재현 때만 지정한다. 실패 트랜잭션은 상태 reverted, 로그 0개다.
//   출력과 종료 코드:
//     채굴됨(상태 success·reverted 모두): 해시·블록·상태·로그 수를 출력하고 종료 코드 0.
//       노드는 실패 트랜잭션을 블록에 넣고도 전송 호출에 오류를 돌려주므로 그 내용도 함께 출력한다.
//     채굴 안 됨(추정 단계 거부, 기본 가스 미달 등): 원인을 출력하고 종료 코드 1.
//   예: SEND_TX_ACTION=issue SEND_TX_REQUEST_ID=101 SEND_TX_EQUIPMENT_ID=201 npm run contract:send-tx
// 이 스크립트와 배포·관리자 등록 스크립트만 노드가 키를 가진 기본 계정으로
// eth_sendTransaction을 쓸 수 있다. 서비스 코드(수집기·shared)에는 쓰지 않는다.
// 컨트랙트 함수 호출자 규칙: 발급·반납은 관리자만 한다. 호출자가 그 배지의 대여자여도
// 실패하지 않는다(관리자는 자기 신청에도 발급하고 자기 배지를 반납 확인할 수 있다).
// 수령은 대여자만, 같은 신청 재발급·유효 배지가 있는 장비 재발급은 실패한다.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { network } from "hardhat";
import { encodeFunctionData, isAddress } from "viem";
import { erbdiBadgeAbi } from "../src/index.ts";
import { type SendOutcome, sendAndLocate } from "./send-tx-core.ts";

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

/**
 * 전송 결과를 보고한다. 채굴됐으면 상태가 reverted여도 해시·블록·상태·로그 수를 출력하고
 * 종료 코드 0으로 둔다. 채굴되지 않았으면 원인(과 해시가 있으면 해시)을 출력하고 종료 코드 1이다.
 */
function reportOutcome(label: string, outcome: SendOutcome): void {
  if (!outcome.mined) {
    console.error(`동작 ${label}`);
    console.error(`시험 전송 실패(채굴 안 됨): ${outcome.nodeError}`);
    if (outcome.hash !== null) {
      console.error(`  트랜잭션 ${outcome.hash}`);
    }
    process.exitCode = 1;
    return;
  }
  const { hash, receipt, nodeError } = outcome;
  console.log(`동작 ${label}`);
  console.log(
    `  트랜잭션 ${hash} (블록 ${receipt.blockNumber}, 상태 ${receipt.status}, 로그 ${receipt.logs.length}개)`,
  );
  if (nodeError !== null) {
    console.log(`  노드 응답 ${nodeError}`);
  }
}

try {
  const action = required("SEND_TX_ACTION");
  const contractAddress = required("CONTRACT_ADDRESS");
  if (!isAddress(contractAddress)) {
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

    if (action === "issue") {
      const requestId = optionalId("SEND_TX_REQUEST_ID");
      const equipmentId = optionalId("SEND_TX_EQUIPMENT_ID");
      if (requestId === null || equipmentId === null) {
        throw new Error("issue에는 SEND_TX_REQUEST_ID·SEND_TX_EQUIPMENT_ID가 필요하다");
      }
      const admin = walletAt(optionalIndex("SEND_TX_ADMIN_INDEX", 1));
      const renterAddress = walletAt(optionalIndex("SEND_TX_RENTER_INDEX", 3)).account.address;
      const data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "issueBadge",
        args: [requestId, equipmentId, renterAddress],
      });
      const outcome = await sendAndLocate(publicClient, admin, {
        to: contractAddress,
        data,
        gas,
      });
      reportOutcome(
        `issue (호출 ${admin.account.address}, 대여자 ${renterAddress}, 신청 ${requestId}, 장비 ${equipmentId})`,
        outcome,
      );
    } else if (action === "receive") {
      const badgeId = optionalId("SEND_TX_BADGE_ID");
      if (badgeId === null) {
        throw new Error("receive에는 SEND_TX_BADGE_ID가 필요하다");
      }
      const renter = walletAt(optionalIndex("SEND_TX_RENTER_INDEX", 3));
      const data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "receiveBadge",
        args: [badgeId],
      });
      const outcome = await sendAndLocate(publicClient, renter, {
        to: contractAddress,
        data,
        gas,
      });
      reportOutcome(`receive (호출 ${renter.account.address}, 배지 ${badgeId})`, outcome);
    } else if (action === "return") {
      const badgeId = optionalId("SEND_TX_BADGE_ID");
      if (badgeId === null) {
        throw new Error("return에는 SEND_TX_BADGE_ID가 필요하다");
      }
      const admin = walletAt(optionalIndex("SEND_TX_ADMIN_INDEX", 1));
      const data = encodeFunctionData({
        abi: erbdiBadgeAbi,
        functionName: "returnBadge",
        args: [badgeId],
      });
      const outcome = await sendAndLocate(publicClient, admin, {
        to: contractAddress,
        data,
        gas,
      });
      reportOutcome(`return (호출 ${admin.account.address}, 배지 ${badgeId})`, outcome);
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
