// /api 호출. 오류는 RFC 9457 problem details로 받고, 로그인이 풀렸으면(code가 unauthenticated)
// Web Locks로 갱신을 하나씩 처리한다(웹 앱 설계 6절, 명세의 '토큰 갱신').
// 쿠키를 바꾸는 요청(login·logout·signup)도 같은 락 안에서 보내 갱신 응답과 순서가 뒤바뀌지 않게 한다.
// 토큰은 HttpOnly 쿠키라 여기서 읽지 않는다. 브라우저가 같은 출처 요청에 쿠키를 싣는다.

import {
  type BadgeHistoryPage,
  type EndpointName,
  type Equipment,
  type EquipmentAdminDetail,
  type EquipmentAdminPage,
  type EquipmentCategory,
  type EquipmentCategoryList,
  type EquipmentCategoryRequest,
  type EquipmentDetail,
  type EquipmentPage,
  type ErrorCode,
  endpoints,
  type IssueInput,
  isModel,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type Model,
  type NonceResponse,
  type Problem,
  type ProfileRequest,
  type RentalRequest,
  type RentalRequestCreate,
  type RentalRequestDetail,
  type RentalRequestPage,
  type RequestStatus,
  type SchemaName,
  type SignupRequest,
  type Statistics,
  type TransactionStatus,
  type UserPage,
  type UserProfile,
} from "./api-schema.ts";

/** 브라우저 안 모든 탭이 함께 쓰는 갱신 락 이름. */
export const REFRESH_LOCK_NAME = "erbdi-auth-refresh";

/** API가 problem details로 돌려준 오류. */
export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.problem = problem;
  }

  get code(): ErrorCode {
    return this.problem.code;
  }

  get status(): number {
    return this.problem.status;
  }
}

/** API에 닿지 못했거나(연결 실패) 약속된 형식이 아닌 응답을 받았다. */
export class ApiUnreachableError extends Error {
  override readonly name = "ApiUnreachableError";
}

/** 락 하나를 얻어 task를 실행한다. navigator.locks.request와 같은 모양이다. */
export type LockRunner = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/** fetch 중 이 클라이언트가 쓰는 부분. */
export type FetchLike = (path: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  fetch?: FetchLike;
  /** 없으면 navigator.locks를 쓰고, 그것도 없으면 이 탭 안에서만 순서를 지킨다. */
  lock?: LockRunner;
  /** 갱신까지 실패해 로그인이 풀렸을 때 불린다. 로그인 화면으로 보내는 데 쓴다. */
  onSessionExpired?: () => void;
  /** 어느 요청이든 탈퇴 계정(account-withdrawn)으로 거부됐을 때 불린다. 로그아웃 상태로 돌리는 데 쓴다. */
  onAccountWithdrawn?: () => void;
}

/** 목록 조회의 쪽 지정. 생략하면 API 기본값(1쪽, 20행)이다. */
export type PageQuery = {
  page?: number;
  size?: number;
};

/**
 * 장비 등록·수정의 입력. 사진은 파일 1개이고 없으면 보내지 않는다.
 * categoryId는 분류 식별자이고 빈 문자열이면 미분류다. undefined면 보내지 않는다.
 */
export interface EquipmentInput {
  name?: string;
  categoryId?: string;
  photo?: File | null;
}

export interface ApiClient {
  /** POST /api/auth/nonce */
  nonce(): Promise<NonceResponse>;
  /** POST /api/auth/login */
  login(body: LoginRequest): Promise<LoginResponse>;
  /** POST /api/auth/logout */
  logout(): Promise<void>;
  /** GET /api/me */
  me(): Promise<MeResponse>;
  /** POST /api/me */
  signup(body: SignupRequest): Promise<MeResponse>;
  /**
   * GET /api/equipment (관리자면 행마다 suspended가 있는 EquipmentAdminPage).
   * categoryId는 분류 식별자 또는 none(미분류)이고 undefined면 보내지 않는다(전체).
   */
  listEquipment(
    query?: PageQuery & { q?: string; categoryId?: string },
  ): Promise<EquipmentPage | EquipmentAdminPage>;
  /** GET /api/equipment/{id} */
  getEquipment(id: string): Promise<EquipmentDetail | EquipmentAdminDetail>;
  /** POST /api/equipment (multipart/form-data) */
  createEquipment(input: EquipmentInput & { name: string }): Promise<Equipment>;
  /** PATCH /api/equipment/{id} (multipart/form-data) */
  updateEquipment(id: string, input: EquipmentInput): Promise<Equipment>;
  /** POST /api/equipment/{id}/suspend (관리자). 대여권이 유효하면 409 equipment-badge-active */
  suspendEquipment(id: string): Promise<Equipment>;
  /** POST /api/equipment/{id}/resume (관리자) */
  resumeEquipment(id: string): Promise<Equipment>;
  /** POST /api/requests */
  createRequest(body: RentalRequestCreate): Promise<RentalRequest>;
  /** GET /api/requests (renterId·department는 관리자가 대상자·부서별로 거를 때만 의미가 있다) */
  listRequests(
    query?: PageQuery & { status?: RequestStatus; renterId?: string; department?: string },
  ): Promise<RentalRequestPage>;
  /** GET /api/requests/{id} */
  getRequest(id: string): Promise<RentalRequestDetail>;
  /** GET /api/requests/{id}/issue-input */
  getIssueInput(id: string): Promise<IssueInput>;
  /** GET /api/transactions/{hash} */
  getTransaction(hash: string): Promise<TransactionStatus>;
  /** GET /api/equipment/{id}/badges */
  listEquipmentBadges(id: string, query?: PageQuery): Promise<BadgeHistoryPage>;
  /** GET /api/statistics */
  getStatistics(): Promise<Statistics>;
  /** PATCH /api/me (이름·부서·연락처. 지갑 주소는 바꾸지 않는다) */
  updateProfile(body: ProfileRequest): Promise<UserProfile>;
  /** POST /api/me/withdraw (204). 쿠키를 지우므로 갱신 락 안에서 보낸다. */
  withdraw(): Promise<void>;
  /** GET /api/users (관리자, 대상자 select용 가입 사용자 한 쪽) */
  listUsers(query?: PageQuery): Promise<UserPage>;
  /** GET /api/equipment-categories */
  listCategories(): Promise<EquipmentCategoryList>;
  /** POST /api/equipment-categories (관리자) */
  createCategory(body: EquipmentCategoryRequest): Promise<EquipmentCategory>;
  /** PATCH /api/equipment-categories/{id} (관리자) */
  updateCategory(id: string, body: EquipmentCategoryRequest): Promise<EquipmentCategory>;
  /** DELETE /api/equipment-categories/{id} (관리자, 204). 사용 중이면 409 category-in-use */
  deleteCategory(id: string): Promise<void>;
  /** 로그인이 풀렸을 때 부를 함수를 정한다(화면 쪽에서 나중에 연결한다). */
  setSessionExpiredHandler(handler: (() => void) | undefined): void;
  /** 탈퇴 계정 응답(403 account-withdrawn)을 받았을 때 부를 함수를 정한다. */
  setAccountWithdrawnHandler(handler: (() => void) | undefined): void;
}

/** 요청 하나의 입력. body는 JSON, form은 multipart 본문이다. */
interface RequestInput {
  body?: unknown;
  form?: FormData;
  /** 경로의 {id}를 바꿀 값. */
  id?: string;
  /** 경로의 {hash}를 바꿀 값. */
  hash?: string;
  query?: Record<string, string | number | undefined>;
}

/** 사진을 보이는 주소. hasPhoto가 true일 때 <img src>로 쓴다. */
export function equipmentPhotoPath(id: string): string {
  return endpoints.equipmentPhoto.path.replace("{id}", encodeURIComponent(id));
}

/** 장비 등록·수정 입력을 multipart 본문으로 만든다. 값이 없는 항목은 넣지 않는다. */
export function buildEquipmentForm(input: EquipmentInput): FormData {
  const form = new FormData();
  if (input.name !== undefined) form.append("name", input.name);
  if (input.categoryId !== undefined) form.append("categoryId", input.categoryId);
  if (input.photo) form.append("photo", input.photo);
  return form;
}

type Outcome = { ok: true; data: unknown } | { ok: false; problem: Problem };

/** 한 탭 안에서 task를 차례로 실행한다. Web Locks가 없는 환경의 대체 수단이다. */
export function createInTabLock(): LockRunner {
  let tail: Promise<unknown> = Promise.resolve();
  return (_name, task) => {
    const run = tail.then(() => task());
    tail = run.catch(() => undefined);
    return run;
  };
}

function defaultLock(): LockRunner {
  if (typeof navigator !== "undefined" && navigator.locks) {
    const locks = navigator.locks;
    return (name, task) => locks.request(name, task);
  }
  return createInTabLock();
}

function unwrap(outcome: Outcome): unknown {
  if (outcome.ok) return outcome.data;
  throw new ApiError(outcome.problem);
}

// 상태 코드가 아니라 code로 판단한다. 로그인 실패(nonce-invalid 등)도 401이지만 갱신 대상이 아니다.
function needsRefresh(outcome: Outcome): boolean {
  return !outcome.ok && outcome.problem.code === "unauthenticated";
}

function expectModel<N extends SchemaName>(name: N, value: unknown): Model<N> {
  if (isModel(name, value)) return value;
  throw new ApiUnreachableError(`API 응답 형식이 명세(${name})와 다르다`);
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const doFetch: FetchLike = options.fetch ?? ((path, init) => globalThis.fetch(path, init));
  const lock = options.lock ?? defaultLock();
  let onSessionExpired = options.onSessionExpired;
  let onAccountWithdrawn = options.onAccountWithdrawn;

  async function send(endpoint: EndpointName, input: RequestInput): Promise<Outcome> {
    const { method } = endpoints[endpoint];
    let path: string = endpoints[endpoint].path;
    if (input.id !== undefined) path = path.replace("{id}", encodeURIComponent(input.id));
    if (input.hash !== undefined) path = path.replace("{hash}", encodeURIComponent(input.hash));
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) params.set(key, String(value));
    }
    const queryString = params.toString();
    if (queryString !== "") path = `${path}?${queryString}`;

    const headers: Record<string, string> = { Accept: "application/json" };
    const init: RequestInit = { method, headers, credentials: "same-origin" };
    if (input.form !== undefined) {
      // Content-Type은 브라우저가 경계 문자열과 함께 정한다. 직접 적지 않는다.
      init.body = input.form;
    } else if (input.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(input.body);
    }

    let response: Response;
    try {
      response = await doFetch(path, init);
    } catch (cause) {
      throw new ApiUnreachableError("API에 연결할 수 없다", { cause });
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      throw new ApiUnreachableError(`API 응답을 읽을 수 없다 (HTTP ${response.status})`);
    }
    if (response.ok) return { ok: true, data: parsed };
    if (isModel("ProblemResponse", parsed)) {
      // 탈퇴 상태에서는 로그인 외 API가 모두 account-withdrawn이다. 어느 화면의 요청이든 로그아웃 상태로 돌린다.
      if (parsed.code === "account-withdrawn") onAccountWithdrawn?.();
      return { ok: false, problem: parsed };
    }
    throw new ApiUnreachableError(`API 응답을 읽을 수 없다 (HTTP ${response.status})`);
  }

  /**
   * 갱신 락을 쥔 채로 요청을 보낸다. unauthenticated면 refresh 후 한 번 더 보낸다.
   * 락은 다시 얻을 수 없으므로(같은 탭이어도 기다리게 된다) 여기서는 request를 부르지 않는다.
   */
  async function sendInLock(endpoint: EndpointName, input: RequestInput): Promise<unknown> {
    const attempt = await send(endpoint, input);
    if (!needsRefresh(attempt)) return unwrap(attempt);

    const refreshed = await send("refresh", {});
    if (!refreshed.ok) {
      if (refreshed.problem.code === "refresh-token-invalid") onSessionExpired?.();
      throw new ApiError(refreshed.problem);
    }

    const retried = await send(endpoint, input);
    if (needsRefresh(retried)) onSessionExpired?.();
    return unwrap(retried);
  }

  async function request(endpoint: EndpointName, input: RequestInput = {}): Promise<unknown> {
    const first = await send(endpoint, input);
    if (!needsRefresh(first)) return unwrap(first);

    // 락을 기다리는 동안 다른 요청·다른 탭이 이미 갱신했을 수 있으므로 원 요청을 먼저 다시 보낸다.
    return lock(REFRESH_LOCK_NAME, () => sendInLock(endpoint, input));
  }

  /**
   * 응답이 쿠키를 설정하거나 지우는 요청(login·logout·signup)은 처음부터 갱신 락 안에서 보낸다.
   * 브라우저는 응답이 도착한 순서로 쿠키를 바꾼다. 락 밖에서 보내면 먼저 나간 refresh의 실패 응답
   * (두 쿠키 삭제)이 login 응답보다 늦게 도착해 방금 받은 쿠키를 지울 수 있다. 락을 얻은 때에는
   * 이 탭과 다른 탭의 refresh가 응답까지 끝나 있다.
   */
  function requestInLock(endpoint: EndpointName, input: RequestInput = {}): Promise<unknown> {
    return lock(REFRESH_LOCK_NAME, () => sendInLock(endpoint, input));
  }

  return {
    nonce: async () => expectModel("NonceResponse", await request("nonce")),
    login: async (body) => expectModel("LoginResponse", await requestInLock("login", { body })),
    logout: async () => {
      await requestInLock("logout");
    },
    me: async () => expectModel("MeResponse", await request("me")),
    signup: async (body) => expectModel("MeResponse", await requestInLock("signup", { body })),
    listEquipment: async (query = {}): Promise<EquipmentPage | EquipmentAdminPage> => {
      const value: unknown = await request("equipmentList", { query });
      // 관리자 응답은 행마다 suspended가 있다. 행이 없으면 둘 다 맞으므로 어느 쪽으로 받아도 같다.
      if (isModel("EquipmentAdminPage", value)) return value;
      return expectModel("EquipmentPage", value);
    },
    getEquipment: async (id): Promise<EquipmentDetail | EquipmentAdminDetail> => {
      const value: unknown = await request("equipmentGet", { id });
      // suspended(필수)나 holder 필드가 있으면 관리자 응답이다(대여자 응답에는 두 필드 자체가 없다).
      if (
        typeof value === "object" &&
        value !== null &&
        ("suspended" in value || "holder" in value)
      ) {
        return expectModel("EquipmentAdminDetail", value);
      }
      return expectModel("EquipmentDetail", value);
    },
    suspendEquipment: async (id) =>
      expectModel("Equipment", await request("equipmentSuspend", { id })),
    resumeEquipment: async (id) =>
      expectModel("Equipment", await request("equipmentResume", { id })),
    // 쿠키를 바꾸지 않는 요청이므로 일반 요청처럼 401일 때만 갱신 락을 쓴다.
    createEquipment: async (input) =>
      expectModel(
        "Equipment",
        await request("equipmentCreate", { form: buildEquipmentForm(input) }),
      ),
    updateEquipment: async (id, input) =>
      expectModel(
        "Equipment",
        await request("equipmentUpdate", { id, form: buildEquipmentForm(input) }),
      ),
    createRequest: async (body) =>
      expectModel("RentalRequest", await request("requestCreate", { body })),
    listRequests: async (query = {}) =>
      expectModel("RentalRequestPage", await request("requestList", { query })),
    getRequest: async (id) =>
      expectModel("RentalRequestDetail", await request("requestDetail", { id })),
    getIssueInput: async (id) => expectModel("IssueInput", await request("issueInput", { id })),
    getTransaction: async (hash) =>
      expectModel("TransactionStatus", await request("transactionStatus", { hash })),
    listEquipmentBadges: async (id, query = {}) =>
      expectModel("BadgeHistoryPage", await request("equipmentBadges", { id, query })),
    getStatistics: async () => expectModel("Statistics", await request("statistics")),
    updateProfile: async (body) =>
      expectModel("UserProfile", await request("profileUpdate", { body })),
    withdraw: async () => {
      await requestInLock("withdraw");
    },
    listUsers: async (query = {}) => expectModel("UserPage", await request("usersList", { query })),
    listCategories: async () => expectModel("EquipmentCategoryList", await request("categoryList")),
    createCategory: async (body) =>
      expectModel("EquipmentCategory", await request("categoryCreate", { body })),
    updateCategory: async (id, body) =>
      expectModel("EquipmentCategory", await request("categoryUpdate", { id, body })),
    deleteCategory: async (id) => {
      await request("categoryDelete", { id });
    },
    setSessionExpiredHandler(handler) {
      onSessionExpired = handler;
    },
    setAccountWithdrawnHandler(handler) {
      onAccountWithdrawn = handler;
    },
  };
}

/** 앱이 쓰는 API 클라이언트. */
export const api = createApiClient();
