// ABI 내보내기 (개발자 실행). 컴파일 결과(artifacts)의 ErbdiBadge ABI를 src/abi.ts로 쓴다.
// 실행: 루트에서 `npm run contract:abi` (hardhat build 뒤 이 스크립트). api·collector·web은
// 워크스페이스 의존 `@erbdi/contracts`로 이 ABI를 가져온다(구현 계획 4절 저장소 구조).
import { writeFile } from "node:fs/promises";
import { readAbiFromArtifact, renderAbiModule } from "./abi-module.ts";

const CONTRACT_NAME = "ErbdiBadge";
const artifactUrl = new URL(
  `../artifacts/contracts/${CONTRACT_NAME}.sol/${CONTRACT_NAME}.json`,
  import.meta.url,
);
const outputUrl = new URL("../src/abi.ts", import.meta.url);

const abi = await readAbiFromArtifact(artifactUrl);

await writeFile(outputUrl, renderAbiModule(abi), "utf8");
console.log(`ABI 항목 ${abi.length}개를 packages/contracts/src/abi.ts로 썼다.`);
