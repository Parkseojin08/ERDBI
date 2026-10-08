// 노드 확인 스크립트 (개발자 실행 시험 스크립트, 서비스 코드 아님).
// 1단계 완료 조건 2(체인 ID)와 DB 테이블 목록 5절 "Hardhat 3.18.1 노드의 해시" 항목을 재실행한다.
//   - 체인 ID 31337 (0x7a69)
//   - 트랜잭션·블록 해시 소문자 반환
//   - 대문자 해시로 영수증 조회 성공
// 해시를 얻으려고 시험 전송 1건(자기 자신에게 0 ETH)을 보낸다. 0번 계정은 배포용 첫 트랜잭션을
// 남겨 두어야 하므로(네트워크 설계 5절) 역할이 없는 19번 기본 계정이 직접 서명해 보낸다.
// 기본 계정은 공개된 니모닉에서 나온 로컬 전용 키다. 노드 주소는 RPC_HTTP_URL(루트 .env).
import { createPublicClient, createWalletClient, http, isHash } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
const TEST_ACCOUNT_INDEX = 19;
const rpcUrl = process.env.RPC_HTTP_URL ?? "http://127.0.0.1:8545";

const transport = http(rpcUrl);
const publicClient = createPublicClient({ chain: hardhat, transport });
const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: TEST_ACCOUNT_INDEX });
const walletClient = createWalletClient({ account, chain: hardhat, transport });

let failures = 0;
function record(item: string, expected: string, actual: string): void {
  const pass = expected === actual;
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"} | ${item} | 기대: ${expected} | 결과: ${actual}`);
}

const isLowerHash = (value: string): boolean => isHash(value) && value === value.toLowerCase();

try {
  console.log(`노드: ${rpcUrl}`);

  const chainId = await publicClient.request({ method: "eth_chainId" });
  record("체인 ID", "0x7a69", chainId);

  const accounts = await walletClient.request({ method: "eth_accounts" });
  record(
    `시험 계정 = 노드 기본 ${TEST_ACCOUNT_INDEX}번 계정`,
    "일치",
    accounts[TEST_ACCOUNT_INDEX]?.toLowerCase() === account.address.toLowerCase()
      ? "일치"
      : "불일치",
  );

  const txHash = await walletClient.sendTransaction({ to: account.address, value: 0n });
  record("트랜잭션 해시 소문자 반환", "소문자", isLowerHash(txHash) ? "소문자" : txHash);

  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const block = await publicClient.request({
    method: "eth_getBlockByNumber",
    params: [`0x${receipt.blockNumber.toString(16)}`, false],
  });
  const blockHash = block?.hash ?? "";
  record(
    "블록 해시 소문자 반환 (블록 조회·영수증)",
    "소문자",
    isLowerHash(blockHash) && isLowerHash(receipt.blockHash) ? "소문자" : blockHash,
  );

  const upperHash = `0x${txHash.slice(2).toUpperCase()}` as const;
  const upperReceipt = await publicClient.request({
    method: "eth_getTransactionReceipt",
    params: [upperHash],
  });
  record(
    "대문자 해시로 영수증 조회",
    "성공",
    upperReceipt?.transactionHash === txHash && upperReceipt.status === "0x1"
      ? "성공"
      : JSON.stringify(upperReceipt),
  );
} catch (error) {
  failures += 1;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`FAIL | 실행 오류 | ${message}`);
}

console.log(failures === 0 ? "결과: 전체 통과" : `결과: 실패 ${failures}건`);
process.exitCode = failures === 0 ? 0 : 1;
