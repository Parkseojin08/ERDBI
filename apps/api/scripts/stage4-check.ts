// 4단계 확인 스크립트 (개발자 실행, 떠 있는 API 대상): npm run api:stage4-check
// 실제 PostgreSQL·Hardhat 노드·R2에 붙은 API로 장비·신청 완료 조건을 확인한다.
// - 관리자만 장비 등록·수정, 대여자 요청 거부 / 사진 R2 저장·조회, 교체 후 이전 객체 삭제, 사진 없는 장비
// - 허용 외 형식·크기 상한 초과 거부 / 장비명 검색·대여 가능 여부 / 신청 상태 = 신청, 대여자는 본인 신청만
// - 필수 항목의 빈 값·공백 거부 / 사본만 대여 불가인 장비 신청(컨트랙트 기준 수용) / 관리자 검사 응답 시간
//   (컨트랙트에 유효 대여권이 있을 때의 신청 거부 409는 stage6-check가 실제 발급·수령으로 본다)
// - 0번 계정으로 관리자 해제 직후 관리자 기능 거부(노드에 해제 트랜잭션을 보내고, 확인 뒤 다시 등록한다.
//   개발자 실행 예외. Hardhat 0번 계정 키는 공개된 키라 로컬에서만 쓴다)
// 전제: npm run db:migrate, npm run node, npm run contract:deploy, npm run api
// users에 Hardhat 1·3·4번 계정 행이 있으면 멈춘다. 만든 장비·신청·사용자·R2 객체는 끝에 지운다.
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { DeleteObjectCommand, HeadObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { Pool } from "pg";
import { createPublicClient, createWalletClient, http } from "viem";
import { hardhat } from "viem/chains";
import { ConfigError, loadConfig } from "../src/config/config.ts";
import { photoKey } from "../src/infra/r2/photo.key.ts";
import { createR2Client } from "../src/infra/r2/r2.client.ts";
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
const authority = hardhatAccount(0);
const admin = hardhatAccount(1);
const renter = hardhatAccount(3);
const other = hardhatAccount(4);
const wallets = [admin, renter, other];

const pool = new Pool({ connectionString: config.databaseUrl });
const r2 = createR2Client(config.r2);
const transport = http(config.rpcHttpUrl);
const chain = { ...hardhat, id: config.chainId };
const publicClient = createPublicClient({ chain, transport });
const authorityClient = createWalletClient({ account: authority.account, chain, transport });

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
  readonly bytes: Buffer;
  readonly headers: Headers;
  readonly ms: number;
}

/** 로그인한 클라이언트의 쿠키로 요청한다. 본문은 JSON 객체 또는 FormData. */
async function send(
  client: ApiClient,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: object | FormData,
): Promise<Reply> {
  const headers: Record<string, string> = {};
  const access = client.cookies.erbdi_access;
  if (access !== undefined) {
    headers.Cookie = `erbdi_access=${access}`;
  }
  if (method !== "GET") {
    headers.Origin = config.webOrigin;
  }
  let payload: string | FormData | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const started = performance.now();
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: payload }),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const ms = performance.now() - started;
  const contentType = response.headers.get("content-type") ?? "";
  const parsed: unknown = contentType.includes("json") ? JSON.parse(bytes.toString("utf8")) : null;
  return {
    status: response.status,
    contentType,
    body: parsed,
    bytes,
    headers: response.headers,
    ms,
  };
}

function prop(reply: Reply, name: string): unknown {
  const { body } = reply;
  return typeof body === "object" && body !== null
    ? Object.getOwnPropertyDescriptor(body, name)?.value
    : undefined;
}

/** 목록 응답의 items. 각 항목은 객체로 읽는다 */
function items(reply: Reply): Record<string, unknown>[] {
  const value = prop(reply, "items");
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
      )
    : [];
}

function addressOf(item: Record<string, unknown>): unknown {
  const requester = item.requester;
  return typeof requester === "object" && requester !== null && "address" in requester
    ? requester.address
    : undefined;
}

function summary(reply: Reply): string {
  return `${reply.status} ${reply.body === null ? reply.contentType : JSON.stringify(reply.body)}`;
}

function isProblem(reply: Reply, status: number, code: string): boolean {
  return (
    reply.status === status &&
    reply.contentType.startsWith("application/problem+json") &&
    prop(reply, "code") === code
  );
}

function image(head: readonly number[], length: number): Blob {
  const data = new Uint8Array(length);
  data.set(head);
  return new Blob([data]);
}
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

function form(fields: Record<string, string>, photo?: Blob): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }
  if (photo !== undefined) {
    data.append("photo", photo, "photo.bin");
  }
  return data;
}

async function objectType(photoId: string): Promise<string | null> {
  try {
    const head = await r2.send(
      new HeadObjectCommand({ Bucket: config.r2.bucket, Key: photoKey(photoId) }),
    );
    return head.ContentType ?? "";
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
      return null;
    }
    throw error;
  }
}

async function photoIdOf(equipmentId: string): Promise<string | null> {
  const { rows } = await pool.query<{ photoId: string | null }>(
    `SELECT photo_id AS "photoId" FROM equipment WHERE id = $1`,
    [equipmentId],
  );
  return rows[0]?.photoId ?? null;
}

async function setAdmin(registered: boolean): Promise<void> {
  const hash = await authorityClient.writeContract({
    address: config.contractAddress,
    abi: erbdiBadgeAbi,
    functionName: registered ? "registerAdmin" : "revokeAdmin",
    args: [admin.address],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`관리자 ${registered ? "등록" : "해제"} 트랜잭션 실패: ${hash}`);
  }
}

function stats(values: readonly number[]): string {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return `n=${sorted.length} 중앙값 ${at(0.5).toFixed(1)}ms, p90 ${at(0.9).toFixed(1)}ms, 최대 ${at(1).toFixed(1)}ms`;
}

const createdEquipment: string[] = [];
const badgeIds: string[] = [];
const photoIds = new Set<string>();
let revoked = false;

const existing = await pool.query("SELECT 1 FROM users WHERE wallet_address = ANY($1)", [
  wallets.map((wallet) => wallet.address),
]);
if (existing.rowCount !== 0) {
  console.error("Hardhat 1·3·4번 계정이 이미 users에 있다. 지운 뒤 다시 실행한다.");
  await pool.end();
  process.exit(1);
}

try {
  // 가입
  const clients = new Map<string, ApiClient>();
  for (const [wallet, name] of [
    [admin, "확인 관리자"],
    [renter, "확인 대여자"],
    [other, "다른 대여자"],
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
  const marker = `확인${Date.now()}`;

  // 1. 대여자의 장비 등록·수정 거부
  const countBefore = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM equipment");
  const denied = await send(
    renterApi,
    "POST",
    "/api/equipment",
    form({ name: `${marker} 대여자` }, image(PNG, 64)),
  );
  const countAfter = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM equipment");
  check(
    "대여자의 장비 등록은 admin-required(403), 행이 늘지 않음",
    isProblem(denied, 403, "admin-required") && countBefore.rows[0]?.n === countAfter.rows[0]?.n,
    summary(denied),
  );

  // 2. 사진 있는 장비 등록 → R2 저장
  const pngBlob = image(PNG, 2048);
  const created = await send(
    adminApi,
    "POST",
    "/api/equipment",
    form({ name: `  ${marker} 카메라  ` }, pngBlob),
  );
  const equipmentId = String(prop(created, "id"));
  createdEquipment.push(equipmentId);
  const firstPhoto = await photoIdOf(equipmentId);
  if (firstPhoto !== null) photoIds.add(firstPhoto);
  check(
    "관리자 장비 등록(multipart, 사진 PNG) 201, 장비명 공백 제거",
    created.status === 201 &&
      prop(created, "name") === `${marker} 카메라` &&
      prop(created, "hasPhoto") === true,
    summary(created),
  );
  check(
    "R2 equipment/<photo_id>에 image/png로 저장",
    firstPhoto !== null && (await objectType(firstPhoto)) === "image/png",
    `photo_id ${firstPhoto}`,
  );

  // 3. 대여자의 사진 조회
  const photo = await send(renterApi, "GET", `/api/equipment/${equipmentId}/photo`);
  check(
    "사진 조회(대여자): 같은 바이트, Content-Type image/png, no-store",
    photo.status === 200 &&
      photo.contentType === "image/png" &&
      photo.headers.get("cache-control") === "no-store" &&
      Buffer.compare(photo.bytes, Buffer.from(await pngBlob.arrayBuffer())) === 0,
    `${photo.status} ${photo.contentType} ${photo.bytes.length}B`,
  );

  // 4. 교체 → 이전 객체 삭제
  const jpegBlob = image(JPEG, 1024);
  const replaced = await send(
    adminApi,
    "PATCH",
    `/api/equipment/${equipmentId}`,
    form({}, jpegBlob),
  );
  const secondPhoto = await photoIdOf(equipmentId);
  if (secondPhoto !== null) photoIds.add(secondPhoto);
  check(
    "사진 교체 200: 새 객체 image/jpeg, 이전 객체 없음(404)",
    replaced.status === 200 &&
      secondPhoto !== null &&
      secondPhoto !== firstPhoto &&
      (await objectType(secondPhoto)) === "image/jpeg" &&
      firstPhoto !== null &&
      (await objectType(firstPhoto)) === null,
    `${summary(replaced)} ${firstPhoto} → ${secondPhoto}`,
  );
  const after = await send(renterApi, "GET", `/api/equipment/${equipmentId}/photo`);
  check(
    "교체 뒤 사진 조회는 새 사진",
    after.status === 200 &&
      after.contentType === "image/jpeg" &&
      Buffer.compare(after.bytes, Buffer.from(await jpegBlob.arrayBuffer())) === 0,
    `${after.status} ${after.contentType}`,
  );

  // 5. 허용 외 형식·크기 초과·빈 값
  const gif = await send(
    adminApi,
    "PATCH",
    `/api/equipment/${equipmentId}`,
    form({}, image(GIF, 64)),
  );
  check(
    "GIF는 photo-type-unsupported(415)",
    isProblem(gif, 415, "photo-type-unsupported"),
    summary(gif),
  );
  const big = await send(
    adminApi,
    "POST",
    "/api/equipment",
    form({ name: `${marker} 초과` }, image(PNG, config.photoMaxBytes + 1)),
  );
  check(
    `크기 상한(${config.photoMaxBytes}B) + 1B는 photo-too-large(413)`,
    isProblem(big, 413, "photo-too-large"),
    summary(big),
  );
  check(
    "거부한 요청 뒤에도 장비는 교체한 사진을 가리킴",
    (await photoIdOf(equipmentId)) === secondPhoto,
  );
  const blank = await send(adminApi, "POST", "/api/equipment", form({ name: "   " }));
  check(
    "장비명 공백만은 validation-failed(400)",
    isProblem(blank, 400, "validation-failed"),
    summary(blank),
  );

  // 6. 사진 없는 장비
  const plain = await send(adminApi, "POST", "/api/equipment", form({ name: `${marker} 삼각대` }));
  createdEquipment.push(String(prop(plain, "id")));
  const noPhoto = await send(renterApi, "GET", `/api/equipment/${String(prop(plain, "id"))}/photo`);
  check(
    "사진 없는 장비 등록 201(hasPhoto false), 사진 조회 404",
    plain.status === 201 &&
      prop(plain, "hasPhoto") === false &&
      isProblem(noPhoto, 404, "not-found"),
    `${summary(plain)} / ${noPhoto.status}`,
  );

  // 7. 검색·대여 가능 여부
  const search = await send(renterApi, "GET", `/api/equipment?q=${encodeURIComponent(marker)}`);
  const found = items(search);
  check(
    "장비명 검색: 2건, 최근 등록 순, 대여 가능",
    found.length === 2 &&
      found[0]?.id === String(prop(plain, "id")) &&
      found.every((item) => item.available === true) &&
      prop(search, "total") === 2,
    summary(search),
  );

  // 8. 신청: 상태 = 신청, 대여자는 본인 신청만
  const blankReason = await send(renterApi, "POST", "/api/requests", { equipmentId, reason: "  " });
  check(
    "신청 사유 공백만은 validation-failed(400)",
    isProblem(blankReason, 400, "validation-failed"),
    summary(blankReason),
  );
  const mine = await send(renterApi, "POST", "/api/requests", { equipmentId, reason: "확인 신청" });
  const theirs = await send(otherApi, "POST", "/api/requests", {
    equipmentId,
    reason: "다른 사람 신청",
  });
  check(
    "신청 201, 상태 REQUESTED",
    mine.status === 201 && prop(mine, "status") === "REQUESTED" && theirs.status === 201,
    summary(mine),
  );
  const renterList = await send(renterApi, "GET", "/api/requests?size=100");
  const renterItems = items(renterList);
  check(
    "대여자 신청 목록은 본인 신청만",
    renterItems.length === 1 && renterItems.every((item) => addressOf(item) === renter.address),
    `total ${String(prop(renterList, "total"))}`,
  );
  const adminList = await send(adminApi, "GET", "/api/requests?size=100&status=REQUESTED");
  const adminIds = items(adminList).map((item) => item.id);
  check(
    "관리자 신청 목록은 두 사람의 신청 포함",
    adminIds.includes(String(prop(mine, "id"))) && adminIds.includes(String(prop(theirs, "id"))),
    `total ${String(prop(adminList, "total"))}`,
  );

  // 8-2. 사본만 대여 불가인 장비의 신청(badge 사본에 유효 배지를 시험 데이터로 넣는다. 끝에 지운다).
  // 사본이 대여 불가이면 컨트랙트로 다시 확인한다(사용자 결정 2026-10-23). 이 배지는 컨트랙트에 없으므로
  // 컨트랙트 기준으로 신청을 받는다. 컨트랙트에 유효 대여권이 있을 때의 거부(409)는 stage6-check가 본다.
  const badgeId = BigInt(`0x${randomBytes(12).toString("hex")}`).toString();
  badgeIds.push(badgeId);
  await pool.query(
    `INSERT INTO badge (id, request_id, equipment_id, borrower_address, status)
     VALUES ($1, 900000000000000001, $2, $3, 'ISSUED')`,
    [badgeId, equipmentId, renter.address],
  );
  const countRequests = async (): Promise<number | undefined> =>
    (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM request WHERE equipment_id = $1",
        [equipmentId],
      )
    ).rows[0]?.n;
  const requestsBefore = (await countRequests()) ?? 0;
  const copyOnly = await send(renterApi, "POST", "/api/requests", {
    equipmentId,
    reason: "사본만 대여 중인 장비 신청",
  });
  check(
    "사본만 대여 불가(ISSUED 배지 사본, 컨트랙트에 없음)인 장비 신청은 컨트랙트 기준 201, 신청이 1건 늘어남",
    copyOnly.status === 201 && (await countRequests()) === requestsBefore + 1,
    summary(copyOnly),
  );
  const listedBlocked = items(
    await send(renterApi, "GET", `/api/equipment?q=${encodeURIComponent(marker)}`),
  ).find((item) => item.id === equipmentId);
  check("같은 장비의 목록 표시는 available false", listedBlocked?.available === false);
  await pool.query("UPDATE badge SET status = 'RETURNED' WHERE id = $1", [badgeId]);
  const reopened = await send(renterApi, "POST", "/api/requests", {
    equipmentId,
    reason: "반납 뒤 신청",
  });
  check("배지가 RETURNED가 되면 다시 신청 201", reopened.status === 201, summary(reopened));

  // 9. 관리자 검사 응답 시간: 관리자 경로(요청마다 isAdmin) vs 가입 경로
  const adminTimes: number[] = [];
  const registeredTimes: number[] = [];
  for (let index = 0; index < 30; index += 1) {
    adminTimes.push(
      (
        await send(
          adminApi,
          "PATCH",
          `/api/equipment/${equipmentId}`,
          form({ name: `${marker} 카메라 ${index}` }),
        )
      ).ms,
    );
    registeredTimes.push((await send(adminApi, "GET", `/api/equipment/${equipmentId}`)).ms);
  }
  console.log(`INFO  관리자 경로(PATCH 장비명, isAdmin 포함): ${stats(adminTimes)}`);
  console.log(`INFO  가입 경로(GET 장비 상세): ${stats(registeredTimes)}`);
  check(
    "관리자 경로 응답 p90 < 500ms",
    (adminTimes.toSorted((a, b) => a - b)[26] ?? Infinity) < 500,
  );

  // 10. 0번 계정으로 관리자 해제 직후 거부, 다시 등록하면 통과
  await setAdmin(false);
  revoked = true;
  const afterRevoke = await send(
    adminApi,
    "PATCH",
    `/api/equipment/${equipmentId}`,
    form({ name: `${marker} 해제` }),
  );
  const revokedList = await send(adminApi, "GET", "/api/requests?size=100");
  check(
    "관리자 해제 직후 같은 토큰의 장비 수정은 admin-required(403)",
    isProblem(afterRevoke, 403, "admin-required"),
    summary(afterRevoke),
  );
  check(
    "관리자 해제 직후 신청 목록은 본인 신청만(0건)",
    prop(revokedList, "total") === 0,
    summary(revokedList),
  );
  await setAdmin(true);
  revoked = false;
  const afterRestore = await send(
    adminApi,
    "PATCH",
    `/api/equipment/${equipmentId}`,
    form({ name: `${marker} 복구` }),
  );
  check("다시 등록하면 장비 수정 200", afterRestore.status === 200, summary(afterRestore));
} catch (error) {
  failures += 1;
  console.error(`FAIL  중단: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (revoked) {
    await setAdmin(true).catch((error: unknown) =>
      console.error(`관리자 재등록 실패: ${String(error)}`),
    );
  }
  const { rows } = await pool.query<{ photoId: string | null }>(
    `SELECT photo_id AS "photoId" FROM equipment WHERE id = ANY($1::bigint[])`,
    [createdEquipment],
  );
  for (const row of rows) {
    if (row.photoId !== null) photoIds.add(row.photoId);
  }
  await pool.query("DELETE FROM badge WHERE id = ANY($1::numeric[])", [badgeIds]);
  await pool.query("DELETE FROM request WHERE equipment_id = ANY($1::bigint[])", [
    createdEquipment,
  ]);
  await pool.query("DELETE FROM equipment WHERE id = ANY($1::bigint[])", [createdEquipment]);
  await pool.query("DELETE FROM users WHERE wallet_address = ANY($1)", [
    wallets.map((w) => w.address),
  ]);
  for (const photoId of photoIds) {
    await r2.send(new DeleteObjectCommand({ Bucket: config.r2.bucket, Key: photoKey(photoId) }));
  }
  const isAdminNow = await publicClient.readContract({
    address: config.contractAddress,
    abi: erbdiBadgeAbi,
    functionName: "isAdmin",
    args: [admin.address],
  });
  console.log(
    `정리: 장비 ${createdEquipment.length}개·사진 객체 ${photoIds.size}개·사용자 3명 삭제, 1번 계정 관리자 ${isAdminNow}`,
  );
  r2.destroy();
  await pool.end();
}

console.log(failures === 0 ? "결과: 통과" : `결과: 실패 ${failures}건`);
process.exitCode = failures === 0 ? 0 : 1;
