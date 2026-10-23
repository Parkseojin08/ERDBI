// 로그인 흐름 확인 스크립트 (개발자 실행, 3단계 완료 조건의 API 부분).
// 떠 있는 API 프로세스(http://127.0.0.1:API_PORT)를 실제 HTTP로 부른다.
// Hardhat 1번(관리자)·3번(대여자) 기본 계정으로 로그인 메시지에 서명한다. 메시지 서명은
// 트랜잭션이 아니며 노드에 아무것도 보내지 않는다. 키는 공개된 로컬 전용 값이다.
// 전제: npm run db:migrate → npm run node → npm run contract:deploy → npm run api
// 만료 확인은 API와 이 스크립트를 같은 짧은 수명으로 실행할 때만 한다
// (예: NONCE_TTL=2s ACCESS_TOKEN_TTL=3s). 시험이 만든 users 행(세션 행 포함)은 끝나면 지운다.
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { decodeJwt } from "jose";
import { Pool } from "pg";
import { ConfigError, loadConfig } from "../src/config/config.ts";
import { ApiClient, type ApiResponse } from "../test/api-client.ts";
import { deleteUsers, hardhatAccount } from "../test/support.ts";

/** 이 값 이하의 수명이면 기다렸다가 만료를 확인한다. */
const WAITABLE_TTL_MS = 10_000;
const SIGNUP = { name: "확인 사용자", department: "확인 부서", contact: "010-0000-0000" };
const COOKIE_TAIL = "Expires=[^;]+; HttpOnly; Secure; SameSite=Strict$";

/** user_session.refresh_token_hash와 같은 계산: 토큰 원문의 SHA-256(소문자 16진수) */
function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
  if (!passed) {
    failures += 1;
  }
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `  (${detail})`}`);
}

function skip(name: string, reason: string): void {
  console.log(`SKIP  ${name}  (${reason})`);
}

function codeOf(response: ApiResponse): string {
  const { body } = response;
  return typeof body === "object" && body !== null && "code" in body ? String(body.code) : "";
}

function field(response: ApiResponse, name: string): unknown {
  const { body } = response;
  return typeof body === "object" && body !== null
    ? Object.getOwnPropertyDescriptor(body, name)?.value
    : undefined;
}

function isProblem(response: ApiResponse, status: number, code: string): boolean {
  return (
    response.status === status &&
    response.contentType.startsWith("application/problem+json") &&
    codeOf(response) === code
  );
}

function summary(response: ApiResponse): string {
  return `${response.status} ${JSON.stringify(response.body)}`;
}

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
const addresses = [admin.address, renter.address];
const pool = new Pool({ connectionString: config.databaseUrl });
const client = () => new ApiClient(baseUrl, config);

/** refresh가 가리키는 세션 행(user_session)의 해시. 세션이 없으면 undefined. */
async function sessionHash(refresh: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ hash: string }>(
    "SELECT refresh_token_hash AS hash FROM user_session WHERE id = $1",
    [String(decodeJwt(refresh).sid)],
  );
  return rows[0]?.hash;
}

/** 그 지갑 사용자의 세션 수(사용자 행이 없으면 0) */
async function sessionCount(address: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM user_session s JOIN users u ON u.id = s.user_id
     WHERE u.wallet_address = $1`,
    [address],
  );
  return rows[0]?.count ?? 0;
}

async function run(): Promise<void> {
  console.log(`대상: ${baseUrl}/api, 웹 주소 ${config.webOrigin}, 체인 ID ${config.chainId}`);

  // 로그인 전
  const anonymous = await client().get("/api/me");
  check("로그인 전 GET /me → 401 unauthenticated", isProblem(anonymous, 401, "unauthenticated"));

  // 로그인 → 미가입이면 가입 → refresh 쿠키 설정
  const api = client();
  const loggedIn = await api.login(renter);
  check(
    "3번 계정 로그인 → 200, registered false",
    loggedIn.status === 200 &&
      field(loggedIn, "address") === renter.address &&
      field(loggedIn, "registered") === false,
    summary(loggedIn),
  );
  check(
    "가입 전 로그인은 access 쿠키만 설정 (HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=수명)",
    new RegExp(`; Max-Age=${config.accessTokenTtlMs / 1000}; Path=/api; ${COOKIE_TAIL}`).test(
      loggedIn.setCookies.erbdi_access ?? "",
    ) && api.cookies.erbdi_refresh === undefined,
    loggedIn.setCookies.erbdi_access?.replace(/^[^;]+/, "erbdi_access=<JWT>"),
  );

  // 가입 값 검증
  for (const [label, name] of [
    ["빈 값", ""],
    ["공백만", "   "],
  ] as const) {
    const rejected = await api.post("/api/me", { ...SIGNUP, name });
    check(
      `가입 이름이 ${label} → 400 validation-failed`,
      isProblem(rejected, 400, "validation-failed"),
      summary(rejected),
    );
  }

  // Origin이 다른 상태 변경 요청
  const crossOrigin = await api.post("/api/me", SIGNUP, { origin: "http://evil.example" });
  check(
    "Origin이 다른 가입 요청 → 403 origin-not-allowed",
    isProblem(crossOrigin, 403, "origin-not-allowed") && (await sessionCount(renter.address)) === 0,
    summary(crossOrigin),
  );

  const signedUp = await api.post("/api/me", SIGNUP);
  check(
    "가입 → 201, registered true, isAdmin false",
    signedUp.status === 201 &&
      field(signedUp, "registered") === true &&
      field(signedUp, "isAdmin") === false,
    summary(signedUp),
  );
  check(
    "가입이 refresh 쿠키 설정 (HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=수명)",
    new RegExp(
      `; Max-Age=${Math.min(config.refreshTokenTtlMs, config.refreshAbsoluteTtlMs) / 1000}; Path=/api/auth; ${COOKIE_TAIL}`,
    ).test(signedUp.setCookies.erbdi_refresh ?? ""),
    signedUp.setCookies.erbdi_refresh?.replace(/^[^;]+/, "erbdi_refresh=<JWT>"),
  );
  const firstRefresh = api.cookies.erbdi_refresh ?? "";
  check(
    "가입이 세션 1개를 만들고 세션 행에는 refresh의 SHA-256 해시만 저장",
    (await sessionCount(renter.address)) === 1 &&
      (await sessionHash(firstRefresh)) === hashRefreshToken(firstRefresh),
  );

  // 관리자 여부(컨트랙트)
  const renterMe = await api.get("/api/me");
  check(
    "GET /me: 3번 계정은 관리자 아님",
    renterMe.status === 200 && field(renterMe, "isAdmin") === false,
    summary(renterMe),
  );
  const adminApi = client();
  await adminApi.login(admin);
  const adminMe = await adminApi.get("/api/me");
  check(
    "GET /me: 1번 계정은 관리자",
    adminMe.status === 200 && field(adminMe, "isAdmin") === true,
    summary(adminMe),
  );

  // 토큰 회전
  const refreshed = await api.post("/api/auth/refresh");
  const secondRefresh = api.cookies.erbdi_refresh ?? "";
  check(
    "갱신 → 204, 새 refresh 발급, 같은 세션 행의 해시 교체",
    refreshed.status === 204 &&
      secondRefresh !== firstRefresh &&
      (await sessionHash(secondRefresh)) === hashRefreshToken(secondRefresh),
    String(refreshed.status),
  );

  // 다른 브라우저 로그인: 세션이 하나 더 생기고 앞 브라우저는 계속 갱신된다(여러 기기 동시 로그인)
  const other = client();
  await other.login(renter);
  const otherRefreshed = await other.post("/api/auth/refresh");
  const keptRefreshed = await api.post("/api/auth/refresh");
  const keptRefresh = api.cookies.erbdi_refresh ?? "";
  check(
    "다른 브라우저 로그인 → 세션 2개, 두 브라우저 모두 갱신 204",
    (await sessionCount(renter.address)) === 2 &&
      otherRefreshed.status === 204 &&
      keptRefreshed.status === 204,
    `${otherRefreshed.status}, ${keptRefreshed.status}`,
  );

  // 이전 refresh 재사용 → 그 세션만 지움, 다시 로그인
  const thief = client();
  thief.cookies.erbdi_refresh = firstRefresh;
  const reused = await thief.post("/api/auth/refresh");
  check(
    "이전 refresh 재사용 → 401 refresh-token-invalid, 그 세션만 지움(다른 브라우저 세션 유지)",
    isProblem(reused, 401, "refresh-token-invalid") &&
      (await sessionHash(keptRefresh)) === undefined &&
      (await sessionCount(renter.address)) === 1,
    summary(reused),
  );
  const afterReuse = await api.post("/api/auth/refresh");
  check(
    "재사용 감지 뒤에는 새 refresh도 401이고 쿠키 삭제",
    isProblem(afterReuse, 401, "refresh-token-invalid") && Object.keys(api.cookies).length === 0,
    summary(afterReuse),
  );
  const relogin = await api.login(renter);
  check(
    "다시 로그인 → registered true, refresh 재발급",
    field(relogin, "registered") === true && api.cookies.erbdi_refresh !== undefined,
    summary(relogin),
  );

  // 잘못된 서명, 재사용 nonce
  const victim = await api.signLogin(renter);
  const forged = await client().post("/api/auth/login", {
    message: victim.message,
    signature: await admin.account.signMessage({ message: victim.message }),
  });
  check(
    "다른 지갑의 서명 → 401 signature-invalid",
    isProblem(forged, 401, "signature-invalid") && forged.setCookies.erbdi_access === undefined,
    summary(forged),
  );
  const once = await api.signLogin(renter);
  const firstUse = await client().post("/api/auth/login", once);
  const secondUse = await client().post("/api/auth/login", once);
  check(
    "같은 nonce 두 번 → 200 뒤 401 nonce-invalid",
    firstUse.status === 200 && isProblem(secondUse, 401, "nonce-invalid"),
    summary(secondUse),
  );

  // 만료
  if (config.nonceTtlMs <= WAITABLE_TTL_MS) {
    const late = await api.signLogin(renter);
    await sleep(config.nonceTtlMs + 500);
    const expired = await client().post("/api/auth/login", late);
    check(
      "만료된 nonce → 401 nonce-invalid",
      isProblem(expired, 401, "nonce-invalid"),
      summary(expired),
    );
  } else {
    skip("만료된 nonce", `NONCE_TTL이 ${config.nonceTtlMs / 1000}초라 기다리지 않음`);
  }
  if (config.accessTokenTtlMs <= WAITABLE_TTL_MS) {
    const session = client();
    await session.login(renter);
    await sleep(config.accessTokenTtlMs + 1500);
    const expired = await session.get("/api/me");
    const renewed = await session.post("/api/auth/refresh");
    const retried = await session.get("/api/me");
    check(
      "access 만료 → 401 unauthenticated → 갱신 204 → 다시 200",
      isProblem(expired, 401, "unauthenticated") &&
        renewed.status === 204 &&
        retried.status === 200,
      `${expired.status} → ${renewed.status} → ${retried.status}`,
    );
  } else {
    skip(
      "access 만료 뒤 갱신",
      `ACCESS_TOKEN_TTL이 ${config.accessTokenTtlMs / 1000}초라 기다리지 않음`,
    );
  }

  // 로그아웃
  const last = client();
  await last.login(renter);
  const lastRefresh = last.cookies.erbdi_refresh ?? "";
  const sessionsBefore = await sessionCount(renter.address);
  const loggedOut = await last.post("/api/auth/logout");
  const afterLogout = await last.get("/api/me");
  check(
    "로그아웃 → 204, 쿠키 삭제, 그 세션만 지움, 이후 GET /me 401",
    loggedOut.status === 204 &&
      Object.keys(last.cookies).length === 0 &&
      (await sessionHash(lastRefresh)) === undefined &&
      (await sessionCount(renter.address)) === sessionsBefore - 1 &&
      afterLogout.status === 401,
    `${loggedOut.status}, ${afterLogout.status}`,
  );
}

const existing = await pool.query("SELECT 1 FROM users WHERE wallet_address = ANY($1)", [
  addresses,
]);
if (existing.rowCount !== 0) {
  console.error("Hardhat 1번·3번 계정이 이미 users에 있다. 그 행을 지우지 않도록 멈춘다.");
  await pool.end();
  process.exit(1);
}

try {
  await run();
} catch (error) {
  failures += 1;
  console.error(`중단: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await deleteUsers(pool, addresses);
  const left = await pool.query("SELECT 1 FROM users WHERE wallet_address = ANY($1)", [addresses]);
  check("시험 데이터 정리 (users에 시험 계정 없음)", left.rowCount === 0);
  await pool.end();
}

console.log(failures === 0 ? "결과: 모두 통과" : `결과: 실패 ${failures}건`);
process.exitCode = failures === 0 ? 0 : 1;
