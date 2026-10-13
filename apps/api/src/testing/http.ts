// HTTP 단위 테스트 도우미: Set-Cookie 해석, 로그인 절차.
import type { Response } from "supertest";
import request from "supertest";
import type { SignedLogin, TestWallet } from "./siwe.ts";
import { signLogin } from "./siwe.ts";
import type { TestApp } from "./test-app.ts";

export interface ParsedCookie {
  readonly value: string;
  /** 속성 이름(소문자) → 값. 값이 없는 속성은 true */
  readonly attributes: Readonly<Record<string, string | true>>;
}

/** 응답의 Set-Cookie 헤더를 쿠키 이름별로 나눈다. */
export function parseSetCookies(response: Response): Record<string, ParsedCookie> {
  const header: unknown = response.headers["set-cookie"];
  const lines = Array.isArray(header) ? header.map(String) : [];
  const cookies: Record<string, ParsedCookie> = {};
  for (const line of lines) {
    const [pair = "", ...rest] = line.split("; ");
    const separator = pair.indexOf("=");
    const attributes: Record<string, string | true> = {};
    for (const attribute of rest) {
      const [name = "", value] = attribute.split("=");
      attributes[name.toLowerCase()] = value ?? true;
    }
    cookies[pair.slice(0, separator)] = { value: pair.slice(separator + 1), attributes };
  }
  return cookies;
}

/** 요청에 실을 Cookie 헤더 값. 브라우저와 달리 Path를 가리지 않으므로 필요한 것만 넘긴다. */
export function cookieHeader(cookies: Readonly<Record<string, string>>): string {
  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

export async function issueNonce(ctx: TestApp): Promise<string> {
  const response = await request(ctx.server)
    .post("/api/auth/nonce")
    .set("Origin", ctx.config.webOrigin)
    .expect(200);
  return String(response.body.nonce);
}

/** nonce를 받아 메시지에 서명한다(로그인 요청 본문). */
export async function prepareLogin(ctx: TestApp, wallet: TestWallet): Promise<SignedLogin> {
  return signLogin(wallet, {
    webOrigin: ctx.config.webOrigin,
    chainId: ctx.config.chainId,
    nonce: await issueNonce(ctx),
  });
}

export function postLogin(ctx: TestApp, body: object) {
  return request(ctx.server).post("/api/auth/login").set("Origin", ctx.config.webOrigin).send(body);
}

export interface Session {
  readonly access: string;
  /** 가입 전이면 없다 */
  readonly refresh: string | undefined;
}

/** nonce 발급 → 서명 → 로그인까지 하고 받은 쿠키 값을 돌려준다. */
export async function login(ctx: TestApp, wallet: TestWallet): Promise<Session> {
  const response = await postLogin(ctx, await prepareLogin(ctx, wallet)).expect(200);
  const cookies = parseSetCookies(response);
  const refresh = cookies.erbdi_refresh?.value;
  return {
    access: cookies.erbdi_access?.value ?? "",
    refresh: refresh === undefined || refresh === "" ? undefined : refresh,
  };
}
