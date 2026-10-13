// /api 호출. 오류는 RFC 9457 problem details로 받고, 로그인이 풀렸으면(code가 unauthenticated)
// Web Locks로 갱신을 하나씩 처리한다(웹 앱 설계 6절, 명세의 '토큰 갱신').
// 토큰은 HttpOnly 쿠키라 여기서 읽지 않는다. 브라우저가 같은 출처 요청에 쿠키를 싣는다.

import {
  type EndpointName,
  type ErrorCode,
  endpoints,
  isModel,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type Model,
  type NonceResponse,
  type Problem,
  type SchemaName,
  type SignupRequest,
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
  /** 로그인이 풀렸을 때 부를 함수를 정한다(화면 쪽에서 나중에 연결한다). */
  setSessionExpiredHandler(handler: (() => void) | undefined): void;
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

  async function send(endpoint: EndpointName, body: unknown): Promise<Outcome> {
    const { method, path } = endpoints[endpoint];
    const headers: Record<string, string> = { Accept: "application/json" };
    const init: RequestInit = { method, headers, credentials: "same-origin" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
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
    if (isModel("ProblemResponse", parsed)) return { ok: false, problem: parsed };
    throw new ApiUnreachableError(`API 응답을 읽을 수 없다 (HTTP ${response.status})`);
  }

  async function request(endpoint: EndpointName, body?: unknown): Promise<unknown> {
    const first = await send(endpoint, body);
    if (!needsRefresh(first)) return unwrap(first);

    return lock(REFRESH_LOCK_NAME, async () => {
      // 락을 기다리는 동안 다른 요청·다른 탭이 이미 갱신했을 수 있으므로 원 요청을 먼저 다시 보낸다.
      const second = await send(endpoint, body);
      if (!needsRefresh(second)) return unwrap(second);

      const refreshed = await send("refresh", undefined);
      if (!refreshed.ok) {
        if (refreshed.problem.code === "refresh-token-invalid") onSessionExpired?.();
        throw new ApiError(refreshed.problem);
      }

      const third = await send(endpoint, body);
      if (needsRefresh(third)) onSessionExpired?.();
      return unwrap(third);
    });
  }

  return {
    nonce: async () => expectModel("NonceResponse", await request("nonce")),
    login: async (body) => expectModel("LoginResponse", await request("login", body)),
    logout: async () => {
      await request("logout");
    },
    me: async () => expectModel("MeResponse", await request("me")),
    signup: async (body) => expectModel("MeResponse", await request("signup", body)),
    setSessionExpiredHandler(handler) {
      onSessionExpired = handler;
    },
  };
}

/** 앱이 쓰는 API 클라이언트. */
export const api = createApiClient();
