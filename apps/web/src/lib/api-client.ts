// /api 호출. 오류는 RFC 9457 problem details로 받는다.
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

/** fetch 중 이 클라이언트가 쓰는 부분. */
export type FetchLike = (path: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  fetch?: FetchLike;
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
}

type Outcome = { ok: true; data: unknown } | { ok: false; problem: Problem };

function unwrap(outcome: Outcome): unknown {
  if (outcome.ok) return outcome.data;
  throw new ApiError(outcome.problem);
}

function expectModel<N extends SchemaName>(name: N, value: unknown): Model<N> {
  if (isModel(name, value)) return value;
  throw new ApiUnreachableError(`API 응답 형식이 명세(${name})와 다르다`);
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const doFetch: FetchLike = options.fetch ?? ((path, init) => globalThis.fetch(path, init));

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
    return unwrap(await send(endpoint, body));
  }

  return {
    nonce: async () => expectModel("NonceResponse", await request("nonce")),
    login: async (body) => expectModel("LoginResponse", await request("login", body)),
    logout: async () => {
      await request("logout");
    },
    me: async () => expectModel("MeResponse", await request("me")),
    signup: async (body) => expectModel("MeResponse", await request("signup", body)),
  };
}

/** 앱이 쓰는 API 클라이언트. */
export const api = createApiClient();
