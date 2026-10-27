// 토큰 쿠키(백엔드 API 설계 4.1): HttpOnly, Secure, SameSite=Strict.
// access는 Path=/api, refresh는 Path=/api/auth라 갱신·로그아웃 요청에만 실린다.
// Max-Age는 토큰 수명과 같다. Secure 쿠키는 localhost·127.0.0.1의 http에서도 저장·전송된다.
import type { CookieOptions, Response } from "express";
import { API_PREFIX } from "../app/app.setup.ts";
import type { IssuedAccessToken } from "./token/token.service.ts";

export const ACCESS_COOKIE = "erbdi_access";
export const REFRESH_COOKIE = "erbdi_refresh";

export const ACCESS_COOKIE_PATH = `/${API_PREFIX}`;
export const REFRESH_COOKIE_PATH = `/${API_PREFIX}/auth`;

const BASE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
} as const satisfies CookieOptions;

export function setAccessCookie(response: Response, access: IssuedAccessToken): void {
  response.cookie(ACCESS_COOKIE, access.token, {
    ...BASE_OPTIONS,
    path: ACCESS_COOKIE_PATH,
    maxAge: access.maxAgeMs,
  });
}

export function setRefreshCookie(response: Response, refresh: IssuedAccessToken): void {
  response.cookie(REFRESH_COOKIE, refresh.token, {
    ...BASE_OPTIONS,
    path: REFRESH_COOKIE_PATH,
    maxAge: refresh.maxAgeMs,
  });
}

/** 쿠키를 지운다. 브라우저는 이름·Path가 같아야 지우므로 설정할 때와 같은 속성을 쓴다. */
export function clearAccessCookie(response: Response): void {
  response.clearCookie(ACCESS_COOKIE, { ...BASE_OPTIONS, path: ACCESS_COOKIE_PATH });
}

export function clearRefreshCookie(response: Response): void {
  response.clearCookie(REFRESH_COOKIE, { ...BASE_OPTIONS, path: REFRESH_COOKIE_PATH });
}
