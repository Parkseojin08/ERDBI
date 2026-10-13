// 시험용 HTTP 클라이언트: 브라우저가 하는 일을 흉내 낸다.
// Set-Cookie를 쿠키 통에 반영하고, 쿠키의 Path에 맞는 요청에만 싣고, Origin 헤더를 붙인다.
import { type SignedLogin, signLogin, type TestWallet } from "../src/testing/siwe.ts";

export interface ApiResponse {
  readonly status: number;
  readonly contentType: string;
  /** JSON 본문. 본문이 없으면 null */
  readonly body: unknown;
  /** 이 응답의 Set-Cookie 원문(쿠키 이름별) */
  readonly setCookies: Readonly<Record<string, string>>;
}

export interface RequestOptions {
  /** Origin 헤더. 기본은 웹 주소 */
  readonly origin?: string;
}

/** 쿠키 이름 → 그 쿠키가 실리는 경로(백엔드 API 설계 4.1) */
const COOKIE_PATHS: Readonly<Record<string, string>> = {
  erbdi_access: "/api",
  erbdi_refresh: "/api/auth",
};

export class ApiClient {
  /** 쿠키 통. 시험에서 직접 넣거나 지울 수 있다 */
  readonly cookies: Record<string, string> = {};
  private readonly baseUrl: string;
  private readonly web: { readonly webOrigin: string; readonly chainId: number };

  constructor(baseUrl: string, web: { readonly webOrigin: string; readonly chainId: number }) {
    this.baseUrl = baseUrl;
    this.web = web;
  }

  get(path: string): Promise<ApiResponse> {
    return this.request("GET", path);
  }

  post(path: string, body?: object, options: RequestOptions = {}): Promise<ApiResponse> {
    return this.request("POST", path, body, options);
  }

  /** nonce를 받아 로그인 메시지에 서명한다. */
  async signLogin(wallet: TestWallet): Promise<SignedLogin> {
    const { body } = await this.post("/api/auth/nonce");
    const nonce: unknown =
      typeof body === "object" && body !== null && "nonce" in body ? body.nonce : undefined;
    if (typeof nonce !== "string") {
      throw new Error("nonce를 받지 못했다");
    }
    return signLogin(wallet, { ...this.web, nonce });
  }

  async login(wallet: TestWallet): Promise<ApiResponse> {
    return this.post("/api/auth/login", await this.signLogin(wallet));
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    body?: object,
    options: RequestOptions = {},
  ): Promise<ApiResponse> {
    const headers: Record<string, string> = {};
    if (method !== "GET") {
      // 브라우저는 POST에 Origin을 항상 붙인다.
      headers.Origin = options.origin ?? this.web.webOrigin;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const cookie = Object.entries(this.cookies)
      .filter(([name]) => {
        const cookiePath = COOKIE_PATHS[name] ?? "/";
        return path === cookiePath || path.startsWith(`${cookiePath}/`);
      })
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    if (cookie !== "") {
      headers.Cookie = cookie;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    const setCookies: Record<string, string> = {};
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";", 1)[0] ?? "";
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      setCookies[name] = line;
      if (value === "") {
        delete this.cookies[name];
      } else {
        this.cookies[name] = value;
      }
    }

    const text = await response.text();
    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "",
      body: text === "" ? null : (JSON.parse(text) as unknown),
      setCookies,
    };
  }
}
