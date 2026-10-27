// 6단계 확인 스크립트 (개발자 실행, 떠 있는 API 대상): npm run api:stage6-check
// 완료 조건 1~9번의 API 쪽을 확인한다. 10·11·13번은 수집기를 멈춰야 해서 제외한다.
// 유효 대여권이 있는 장비의 신청 거부(409, 사본이 대여 불가일 때 컨트랙트로 재확인)도 여기서 본다.
// 전제: npm run db:migrate, npm run node, npm run contract:deploy, npm run collector, npm run api
// (배지 사본은 실제 수집기가 채우게 한다. 수집기가 떠 있어야 처리 중 → 반영됨이 된다).
// 발급·수령·반납은 evm_setAutomine false로 자동 채굴을 끄고 보낸 뒤 evm_mine으로 채굴한다.
// 끝나면(실패 포함) 자동 채굴을 다시 켠다.
// users에 Hardhat 1·3·4·5번 계정 행이 있으면 멈춘다. 만든 사용자·장비·신청은 끝에 지운다.
// badge·badge_event·sync_state에는 직접 쓰지 않는다(읽기와 대조만 한다).
// 실행 뒤 badge·badge_event에는 이 스크립트의 배지 행이 남는다. 통합 테스트의 가드(세 테이블 빈 것)와
// 부딪히므로, 실행 순서는 통합 테스트 먼저·이 스크립트 나중으로 한다.
import { performance } from "node:perf_hooks";
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { Pool } from "pg";
import { createPublicClient, createWalletClient, encodeFunctionData, http } from "viem";
import { hardhat } from "viem/chains";
import { ConfigError, loadConfig } from "../src/config/config.ts";
import { ApiClient } from "../test/api-client.ts";
import { hardhatAccount } from "../test/support.ts";

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  console.error(`설정값 오류 - ${error.message}`);
  process.exit(1);
}

const baseUrl = `http://127.0.0.1:${config.apiPort}`;
const admin = hardhatAccount(1);
const renter = hardhatAccount(3);
const other = hardhatAccount(4);
// 같은 장비에 진행 중 신청이 없는 대여자. 대여 중 장비 신청 거부(equipment-unavailable)를 확인한다.
const late = hardhatAccount(5);
const wallets = [admin, renter, other, late];

const pool = new Pool({ connectionString: config.databaseUrl });
const transport = http(config.rpcHttpUrl);
const chain = { ...hardhat, id: config.chainId };
const publicClient = createPublicClient({ chain, transport });
const adminClient = createWalletClient({ account: admin.account, chain, transport });
const renterClient = createWalletClient({ account: renter.account, chain, transport });

let failures = 0;
function check(name: string, passed: boolean, detail = ""): void {
  if (!passed) {
    failures += 1;
  }
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `  (${detail})`}`);
}

interface Reply {
  readonly status: number;
  readonly contentType: string;
  readonly body: unknown;
}

async function send(
  client: ApiClient,
  method: "GET" | "POST",
  path: string,
  body?: object,
): Promise<Reply> {
  const headers: Record<string, string> = {};
  const access = client.cookies.erbdi_access;
  if (access !== undefined) {
    headers.Cookie = `erbdi_access=${access}`;
  }
  if (method !== "GET") {
    headers.Origin = config.webOrigin;
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { ...headers, "Content-Type": "application/json" },
        }),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get("content-type") ?? "";
  const parsed: unknown = contentType.includes("json") ? JSON.parse(bytes.toString("utf8")) : null;
  return { status: response.status, contentType, body: parsed };
}

function prop(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null
    ? Object.getOwnPropertyDescriptor(body, name)?.value
    : undefined;
}

function summary(reply: Reply): string {
  return `${reply.status} ${reply.body === null ? reply.contentType : JSON.stringify(reply.body)}`;
}

function field(item: unknown, name: string): unknown {
  return typeof item === "object" && item !== null
    ? Object.getOwnPropertyDescriptor(item, name)?.value
    : undefined;
}

function historyOk(history: unknown): boolean {
  return (
    Array.isArray(history) &&
    history.length === 3 &&
    history.every(
      (item: unknown) =>
        typeof field(item, "type") === "string" &&
        typeof field(item, "signer") === "string" &&
        typeof field(item, "blockTime") === "string" &&
        typeof field(item, "txHash") === "string",
    )
  );
}

function findRow(body: unknown, id: string): unknown {
  const items = prop(body, "items");
  if (!Array.isArray(items)) {
    return {};
  }
  return items.find((item) => field(item, "id") === id) ?? {};
}

/** 본문이 객체이고 그 키를 가졌는지. */
function hasKey(body: unknown, name: string): boolean {
  return typeof body === "object" && body !== null && name in body;
}

function isProblem(reply: Reply, status: number, code: string): boolean {
  return (
    reply.status === status &&
    reply.contentType.startsWith("application/problem+json") &&
    prop(reply.body, "code") === code
  );
}

/** 판정이 result가 될 때까지 최대 60초 기다린다. 수집기가 떠 있어야 된다. */
async function waitResult(client: ApiClient, hash: string, result: string): Promise<Reply> {
  const started = performance.now();
  for (;;) {
    const reply = await send(client, "GET", `/api/transactions/${hash}`);
    if (prop(reply.body, "result") === result) {
      return reply;
    }
    if (performance.now() - started > 60_000) {
      return reply;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** 노드 JSON-RPC를 직접 부른다(자동 채굴 끄기·켜기, 수동 채굴). 개발자 실행 예외다. */
async function nodeRpc(method: string, params: unknown[] = []): Promise<void> {
  const response = await fetch(config.rpcHttpUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const reply: unknown = await response.json();
  if (prop(reply, "error") !== undefined) {
    throw new Error(`${method} 실패: ${JSON.stringify(prop(reply, "error"))}`);
  }
}

/**
 * 자동 채굴을 끈 채 트랜잭션을 보내 채굴 전 판정(처리 중)을 읽고, 1블록 채굴한 뒤
 * 반영됨까지 기다린다. 채굴 직후 신청 상세가 처리 중인지는 수집기 속도에 따라 못 볼 수
 * 있어 단정하지 않고 INFO로만 남긴다. 자동 채굴은 성공·실패와 관계없이 다시 켠다.
 */
async function sendThenMine(
  viewer: ApiClient,
  requestId: string,
  write: () => Promise<`0x${string}`>,
): Promise<{ hash: string; beforeMine: Reply; afterMine: Reply; confirmed: Reply }> {
  await nodeRpc("evm_setAutomine", [false]);
  try {
    const hash = (await write()).toLowerCase();
    const beforeMine = await send(viewer, "GET", `/api/transactions/${hash}`);
    await nodeRpc("evm_mine");
    const afterMine = await send(viewer, "GET", `/api/requests/${requestId}`);
    console.log(
      `INFO  채굴 직후 신청 상세 pending=${String(prop(afterMine.body, "pending"))} status=${String(prop(afterMine.body, "status"))}`,
    );
    const confirmed = await waitResult(viewer, hash, "confirmed");
    return { hash, beforeMine, afterMine, confirmed };
  } finally {
    await nodeRpc("evm_setAutomine", [true]);
  }
}

/**
 * 실패 트랜잭션을 노드의 잠금 해제 계정으로 직접 보낸다(contract:send-tx와 같은 경로).
 * 가스를 지정하면 추정 단계를 건너뛰고 채굴된 뒤 revert한다. 채굴이 비동기일 수 있어
 * 최신 블록을 다시 읽으며 nonce·보낸 계정으로 되찾는다. 개발자 실행 예외다.
 */
async function sendFailingIssue(requestId: string, equipmentId: string): Promise<string> {
  const data = encodeFunctionData({
    abi: erbdiBadgeAbi,
    functionName: "issueBadge",
    args: [BigInt(requestId), BigInt(equipmentId), renter.address],
  });
  const nonceBefore = await publicClient.getTransactionCount({
    address: admin.account.address,
    blockTag: "pending",
  });
  const blockBefore = await publicClient.getBlockNumber();
  await fetch(config.rpcHttpUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_sendTransaction",
      params: [{ from: admin.account.address, to: config.contractAddress, data, gas: "0x7530" }],
    }),
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const latest = await publicClient.getBlockNumber();
    for (let number = blockBefore + 1n; number <= latest; number += 1n) {
      const block = await publicClient.getBlock({ blockNumber: number, includeTransactions: true });
      for (const tx of block.transactions) {
        if (
          typeof tx !== "string" &&
          tx.nonce === nonceBefore &&
          tx.from.toLowerCase() === admin.account.address.toLowerCase()
        ) {
          return tx.hash.toLowerCase();
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("실패 트랜잭션의 해시를 찾지 못했다");
}

const createdEquipment: string[] = [];
const createdRequests: string[] = [];

const existing = await pool.query("SELECT 1 FROM users WHERE wallet_address = ANY($1)", [
  wallets.map((wallet) => wallet.address),
]);
if (existing.rowCount !== 0) {
  console.error("Hardhat 1·3·4·5번 계정이 이미 users에 있다. 지운 뒤 다시 실행한다.");
  await pool.end();
  process.exit(1);
}

try {
  const clients = new Map<string, ApiClient>();
  for (const [wallet, name] of [
    [admin, "확인 관리자"],
    [renter, "확인 대여자"],
    [other, "다른 대여자"],
    [late, "늦은 대여자"],
  ] as const) {
    const client = new ApiClient(baseUrl, config);
    await client.login(wallet);
    await client.post("/api/me", { name, department: "확인 부서", contact: "010-0000-0000" });
    clients.set(wallet.address, client);
  }
  const clientOf = (address: string): ApiClient => {
    const client = clients.get(address);
    if (client === undefined) {
      throw new Error("로그인하지 못했다");
    }
    return client;
  };
  const adminApi = clientOf(admin.address);
  const renterApi = clientOf(renter.address);
  const otherApi = clientOf(other.address);

  const created = await pool.query<{ id: string }>(
    "INSERT INTO equipment (name) VALUES ('6단계 확인 장비') RETURNING id::text AS id",
  );
  const equipmentId = created.rows[0]?.id ?? "";
  createdEquipment.push(equipmentId);
  const requested = await send(renterApi, "POST", "/api/requests", {
    equipmentId,
    reason: "6단계 확인 신청",
  });
  const requestId = String(prop(requested.body, "id"));
  createdRequests.push(requestId);
  const otherRequested = await send(otherApi, "POST", "/api/requests", {
    equipmentId,
    reason: "다른 사람 신청",
  });
  const otherRequestId = String(prop(otherRequested.body, "id"));
  createdRequests.push(otherRequestId);

  // 조건 2: 발급 입력과 사전 확인 2가지(신청 배지 → 장비 대여권 순서). 관리자 본인 신청도 입력값을 받는다.
  const input = await send(adminApi, "GET", `/api/requests/${requestId}/issue-input`);
  check(
    "발급 입력 { requestId, equipmentId, renter }",
    input.status === 200 &&
      prop(input.body, "requestId") === requestId &&
      prop(input.body, "equipmentId") === equipmentId &&
      prop(input.body, "renter") === renter.address,
    summary(input),
  );
  const selfRequested = await send(adminApi, "POST", "/api/requests", {
    equipmentId,
    reason: "관리자 본인 신청",
  });
  const selfId = String(prop(selfRequested.body, "id"));
  createdRequests.push(selfId);
  const self = await send(adminApi, "GET", `/api/requests/${selfId}/issue-input`);
  check(
    "관리자 본인 신청도 발급 입력값을 받는다(200)",
    self.status === 200 && prop(self.body, "renter") === admin.address,
    summary(self),
  );

  // 조건 1: 발급(관리자) → 수령(대여자) → 반납(관리자), 단계마다 처리 중 → 반영됨.
  // 자동 채굴을 끄고 보낸 뒤 채굴 전 판정이 pending인지 보고, 채굴 뒤 confirmed를 기다린다.
  const issue = await sendThenMine(renterApi, requestId, () =>
    adminClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "issueBadge",
      args: [BigInt(requestId), BigInt(equipmentId), renter.address],
    }),
  );
  const badgeId = String(
    await publicClient.readContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "badgeByRequest",
      args: [BigInt(requestId)],
    }),
  );
  check(
    "발급 처리 중(채굴 전) → 반영됨",
    prop(issue.beforeMine.body, "result") === "pending" &&
      prop(issue.confirmed.body, "result") === "confirmed",
    `발급 ${issue.hash} 배지 ${badgeId} 채굴 전 ${summary(issue.beforeMine)}`,
  );
  const issuedDetail = await send(renterApi, "GET", `/api/requests/${requestId}`);
  check(
    "발급 반영 뒤 신청 상세 ISSUED·처리 중 아님",
    issuedDetail.status === 200 &&
      prop(issuedDetail.body, "status") === "ISSUED" &&
      prop(issuedDetail.body, "pending") === false &&
      prop(prop(issuedDetail.body, "badge"), "id") === badgeId,
    summary(issuedDetail),
  );
  const issuedList = await send(renterApi, "GET", "/api/equipment?size=100");
  check(
    "발급된 장비는 목록에서 대여 불가",
    field(findRow(issuedList.body, equipmentId), "available") === false,
    summary(issuedList),
  );

  const already = await send(adminApi, "GET", `/api/requests/${requestId}/issue-input`);
  check(
    "신청에 배지 있음은 request-already-issued(409)",
    isProblem(already, 409, "request-already-issued"),
    summary(already),
  );
  const active = await send(adminApi, "GET", `/api/requests/${otherRequestId}/issue-input`);
  check(
    "장비에 유효 대여권 있음은 equipment-badge-active(409)",
    isProblem(active, 409, "equipment-badge-active"),
    summary(active),
  );

  const receive = await sendThenMine(renterApi, requestId, () =>
    renterClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "receiveBadge",
      args: [BigInt(badgeId)],
    }),
  );
  check(
    "수령 처리 중(채굴 전) → 반영됨",
    prop(receive.beforeMine.body, "result") === "pending" &&
      prop(receive.confirmed.body, "result") === "confirmed",
    `수령 ${receive.hash} 채굴 전 ${summary(receive.beforeMine)}`,
  );

  // 유효 대여권이 있는 장비의 신청 거부. 사본이 대여 불가라 컨트랙트로 다시 확인하고,
  // 컨트랙트에도 유효 대여권이 있으므로 equipment-unavailable(409)이다(사용자 결정 2026-10-23).
  const countRequests = async (): Promise<number> =>
    (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM request WHERE equipment_id = $1",
        [equipmentId],
      )
    ).rows[0]?.n ?? -1;
  const requestsBefore = await countRequests();
  // 사람당 같은 장비에 진행 중 신청 1건(사용자 결정 2026-10-27): 다른 대여자는 REQUESTED 신청이 있다.
  const again = await send(otherApi, "POST", "/api/requests", {
    equipmentId,
    reason: "같은 장비 다시 신청",
  });
  if (again.status === 201) {
    createdRequests.push(String(prop(again.body, "id")));
  }
  check(
    "같은 장비에 본인의 진행 중 신청이 있으면 request-in-progress(409), 신청이 늘지 않음",
    isProblem(again, 409, "request-in-progress") && (await countRequests()) === requestsBefore,
    summary(again),
  );
  const blocked = await send(clientOf(late.address), "POST", "/api/requests", {
    equipmentId,
    reason: "대여 중 신청",
  });
  if (blocked.status === 201) {
    createdRequests.push(String(prop(blocked.body, "id")));
  }
  check(
    "유효 대여권(RENTED)이 있는 장비 신청은 equipment-unavailable(409), 신청이 늘지 않음",
    isProblem(blocked, 409, "equipment-unavailable") && (await countRequests()) === requestsBefore,
    summary(blocked),
  );

  // 조건 5: 장비 상세 역할별 노출(수령 반영 뒤, 유효 대여권이 있는 동안).
  const renterDetail = await send(renterApi, "GET", `/api/equipment/${equipmentId}`);
  check(
    "대여자는 대여 가능·불가만(holder 필드 없음)",
    renterDetail.status === 200 &&
      typeof prop(renterDetail.body, "available") === "boolean" &&
      !hasKey(renterDetail.body, "holder"),
    summary(renterDetail),
  );
  const adminDetail = await send(adminApi, "GET", `/api/equipment/${equipmentId}`);
  const holder = prop(adminDetail.body, "holder");
  check(
    "관리자는 권한자 정보(배지 식별자·대여자·배지 상태)",
    adminDetail.status === 200 &&
      typeof holder === "object" &&
      holder !== null &&
      prop(holder, "badgeId") === badgeId &&
      prop(prop(holder, "borrower"), "address") === renter.address &&
      prop(holder, "badgeStatus") === "RENTED",
    summary(adminDetail),
  );

  const giveBack = await sendThenMine(renterApi, requestId, () =>
    adminClient.writeContract({
      address: config.contractAddress,
      abi: erbdiBadgeAbi,
      functionName: "returnBadge",
      args: [BigInt(badgeId)],
    }),
  );
  check(
    "반납 처리 중(채굴 전) → 반영됨",
    prop(giveBack.beforeMine.body, "result") === "pending" &&
      prop(giveBack.confirmed.body, "result") === "confirmed",
    `반납 ${giveBack.hash} 채굴 전 ${summary(giveBack.beforeMine)}`,
  );
  const returnedDetail = await send(renterApi, "GET", `/api/requests/${requestId}`);
  check(
    "반납 반영 뒤 신청 상세 RETURNED",
    prop(returnedDetail.body, "status") === "RETURNED",
    summary(returnedDetail),
  );
  const returnedEquipment = await send(adminApi, "GET", `/api/equipment/${equipmentId}`);
  check(
    "반납 반영 뒤 관리자 장비 상세의 holder는 null",
    returnedEquipment.status === 200 &&
      hasKey(returnedEquipment.body, "holder") &&
      prop(returnedEquipment.body, "holder") === null,
    summary(returnedEquipment),
  );

  // 조건 3: 가스를 지정해 보낸 실패 트랜잭션 → 실패.
  const failedHash = await sendFailingIssue(requestId, equipmentId);
  const failed = await waitResult(renterApi, failedHash, "failed");
  check(
    "가스 지정 실패 트랜잭션은 failed",
    prop(failed.body, "result") === "failed",
    `실패 ${failedHash}`,
  );

  // 조건 4: 관리자 등록 트랜잭션 해시 → 대상 아님.
  const authorityClient = createWalletClient({
    account: hardhatAccount(0).account,
    chain,
    transport,
  });
  const ninth = hardhatAccount(9);
  const registerHash = await authorityClient.writeContract({
    address: config.contractAddress,
    abi: erbdiBadgeAbi,
    functionName: "registerAdmin",
    args: [ninth.account.address],
  });
  await publicClient.waitForTransactionReceipt({ hash: registerHash });
  const unrelated = await send(renterApi, "GET", `/api/transactions/${registerHash.toLowerCase()}`);
  check(
    "관리자 등록 트랜잭션은 unrelated",
    prop(unrelated.body, "result") === "unrelated",
    summary(unrelated),
  );
  const revokeHash = await authorityClient.writeContract({
    address: config.contractAddress,
    abi: erbdiBadgeAbi,
    functionName: "revokeAdmin",
    args: [ninth.account.address],
  });
  await publicClient.waitForTransactionReceipt({ hash: revokeHash });

  // 조건 6·7: 본인 배지 이력만, 이력 항목.
  const othersBadges = await send(otherApi, "GET", `/api/equipment/${equipmentId}/badges?size=100`);
  check(
    "대여자는 본인 배지 이력만(남은 total 0)",
    prop(othersBadges.body, "total") === 0,
    summary(othersBadges),
  );
  const myBadges = await send(renterApi, "GET", `/api/equipment/${equipmentId}/badges?size=100`);
  check(
    "이력에 전환 종류·서명자·블록 시각·트랜잭션 해시",
    historyOk(prop(myBadges.body, "items")),
    summary(myBadges),
  );

  // 조건 8: 발급된 장비는 목록에서 대여 불가(반납 뒤 가능).
  const listed = await send(renterApi, "GET", "/api/equipment?size=100");
  check(
    "반납 뒤 목록에서 대여 가능",
    field(findRow(listed.body, equipmentId), "available") === true,
    summary(listed),
  );

  // 조건 9: 통계 값이 DB와 일치.
  const statistics = await send(adminApi, "GET", "/api/statistics");
  const { rows: expectedEquipment } = await pool.query(
    `SELECT e.id::text AS "equipmentId", e.name AS "equipmentName",
      count(b.id)::int AS "issuedCount",
      COALESCE(bool_or(b.status = 'RENTED'), false) AS rented
     FROM equipment e LEFT JOIN badge b ON b.equipment_id = e.id
     GROUP BY e.id ORDER BY e.id DESC`,
  );
  const { rows: expectedRequests } = await pool.query<{ status: string | null; total: number }>(
    `SELECT b.status, count(*)::int AS total
     FROM request r LEFT JOIN LATERAL (
       SELECT bg.status FROM badge bg WHERE bg.request_id = r.id ORDER BY bg.id DESC LIMIT 1
     ) b ON true
     GROUP BY b.status`,
  );
  const expectedCounts: Record<string, number> = {
    REQUESTED: 0,
    ISSUED: 0,
    RENTED: 0,
    RETURNED: 0,
  };
  for (const row of expectedRequests) {
    expectedCounts[row.status ?? "REQUESTED"] = row.total;
  }
  check(
    "통계 값이 DB와 일치",
    JSON.stringify(prop(statistics.body, "equipment")) === JSON.stringify(expectedEquipment) &&
      JSON.stringify(prop(statistics.body, "requests")) === JSON.stringify(expectedCounts),
    summary(statistics),
  );
} catch (error) {
  failures += 1;
  console.error(`FAIL  중단: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  // 중간에 실패해도 자동 채굴은 켜 둔다(노드 기본값으로 되돌림).
  await nodeRpc("evm_setAutomine", [true]).catch((error: unknown) => {
    failures += 1;
    console.error(
      `FAIL  자동 채굴 다시 켜기: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  await pool.query("DELETE FROM request WHERE id = ANY($1::bigint[])", [createdRequests]);
  await pool.query("DELETE FROM equipment WHERE id = ANY($1::bigint[])", [createdEquipment]);
  const deletedUsers = await pool.query("DELETE FROM users WHERE wallet_address = ANY($1)", [
    wallets.map((w) => w.address),
  ]);
  console.log(
    `정리: 신청 ${createdRequests.length}건·장비 ${createdEquipment.length}개·사용자 ${deletedUsers.rowCount ?? 0}명 삭제`,
  );
  await pool.end();
}

console.log(failures === 0 ? "결과: 통과" : `결과: 실패 ${failures}건`);
process.exitCode = failures === 0 ? 0 : 1;
