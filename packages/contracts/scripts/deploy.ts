// 배포 스크립트 (개발자 실행, 서비스 코드 아님).
// 실행: 루트에서 `npm run contract:deploy` (먼저 `npm run node`로 노드를 띄운다).
//   0번 계정의 첫 트랜잭션으로 ErbdiBadge를 배포하고, 이어서 1번 계정을 관리자로 등록한다.
//   노드를 재시작한 직후에만 성공한다(배포 계정 nonce 0). 결과 주소는 루트 .env의 CONTRACT_ADDRESS에 쓴다.
import { network } from "hardhat";
import { deployErbdiBadge } from "./deploy-core.ts";

const connection = await network.create("localhost");

try {
  const result = await deployErbdiBadge(connection.viem);
  console.log("배포 완료 (0번 계정 첫 트랜잭션)");
  console.log(
    `  컨트랙트   ${result.address}  (블록 ${result.deployBlockNumber}, ${result.deployTxHash})`,
  );
  console.log(`  관리 권한  ${result.authority}  (0번 계정)`);
  console.log(
    `  관리자     ${result.admin}  (1번 계정, 블록 ${result.registerAdminBlockNumber}, ${result.registerAdminTxHash})`,
  );
  console.log("");
  console.log("루트 .env에 아래 값을 둔다.");
  console.log(`CONTRACT_ADDRESS=${result.address}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`배포 실패: ${message}`);
  process.exitCode = 1;
} finally {
  await connection.close();
}
