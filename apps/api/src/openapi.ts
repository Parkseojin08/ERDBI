// OpenAPI 명세(백엔드 API 설계 4절 규약). 컨트롤러·DTO의 데코레이터에서 만든다.
// 저장소의 apps/api/openapi.json이 이 결과와 같은지 테스트(openapi.test.ts)가 검사한다.
// 명세를 내려 주는 경로는 두지 않는다(엔드포인트는 백엔드 API 설계 5절·4.1 것만).
import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from "@nestjs/swagger";
import {
  ACCESS_COOKIE,
  ACCESS_COOKIE_PATH,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
} from "./auth/auth.cookies.ts";
import { PROBLEM_CONTENT_TYPE, PROBLEM_TYPE_PREFIX, PROBLEMS } from "./common/problem.ts";

function problemTable(): string {
  const rows = Object.entries(PROBLEMS)
    .toSorted(([a, x], [b, y]) => x.status - y.status || a.localeCompare(b))
    .map(([code, { status, title }]) => `| \`${code}\` | ${status} | ${title} |`);
  return ["| code | 상태 | 뜻 |", "|---|---|---|", ...rows].join("\n");
}

function description(): string {
  return `ERBDI 백엔드 API. 모든 경로는 \`/api\` 아래에 있다. 요청·응답 본문은 JSON이다.

## 공통

- 웹은 API를 같은 출처로 부른다(개발 중에는 Vite proxy가 \`/api\`를 경로 그대로 API로 전달). CORS 헤더는 내보내지 않는다.
- **Origin 확인**: GET·HEAD·OPTIONS가 아닌 요청은 \`Origin\` 헤더가 웹 주소(설정값 \`WEB_ORIGIN\`, 기본 \`http://localhost:5173\`)와 글자 그대로 같아야 한다. 다르거나 없으면 \`origin-not-allowed\`(403). 브라우저가 붙이는 값을 그대로 두면 된다. 웹을 \`http://127.0.0.1:5173\`으로 열면 \`WEB_ORIGIN\`과 달라 거부된다.
- 지갑 주소는 응답에서 항상 소문자다.
- 요청 본문에 정의되지 않은 필드가 있으면 \`validation-failed\`다.
- 성공 응답에는 \`Cache-Control: no-store\`가 붙는다.

## 로그인 메시지

EIP-4361(Sign-In with Ethereum) 메시지를 \`personal_sign\`(EIP-191)으로 서명한다. viem의 \`createSiweMessage\`(\`viem/siwe\`)가 만드는 형식 그대로다.

\`\`\`
localhost:5173 wants you to sign in with your Ethereum account:
0x70997970C51812dc3A010C7d01b50e0d17dc79C8


URI: http://localhost:5173
Version: 1
Chain ID: 31337
Nonce: a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6
Issued At: 2026-10-12T00:00:00.000Z
\`\`\`

statement를 넣지 않으므로 주소 다음에 빈 줄이 2개다. Nonce 자리에는 \`POST /api/auth/nonce\`가 준 값을 넣는다.

| 항목 | 값 | 틀리면 |
|---|---|---|
| 첫 줄의 도메인 | 웹 주소의 호스트(포트 포함), 예: \`localhost:5173\` (\`window.location.host\`) | \`siwe-domain-mismatch\` |
| 주소 | 서명하는 지갑 주소(EIP-55 대소문자) | \`signature-invalid\` |
| statement(선택) | 아무 문장이나 가능. 없어도 된다 | - |
| URI | 출처가 웹 주소와 같은 URL, 예: \`http://localhost:5173\` (\`window.location.origin\`) | \`siwe-domain-mismatch\` |
| Version | \`1\` | \`siwe-message-invalid\` |
| Chain ID | \`31337\`(설정값 \`CHAIN_ID\`) | \`siwe-chain-mismatch\` |
| Nonce | \`POST /api/auth/nonce\`의 nonce. 1회용, 수명은 설정값 \`NONCE_TTL\`(기본 5분) | \`nonce-invalid\` |
| Issued At | 필수(ISO 8601) | \`siwe-message-invalid\` |
| Expiration Time·Not Before(선택) | 있으면 지금이 그 범위 안이어야 한다 | \`siwe-message-invalid\` |

절차: \`POST /api/auth/nonce\` → 메시지 작성 → 지갑 서명 → \`POST /api/auth/login\`에 메시지 원문과 서명 전송. nonce는 로그인 요청에 한 번 쓰면 성공·실패와 관계없이 사라진다. API를 재시작하면 발급해 둔 nonce도 사라진다.

## 쿠키

토큰은 쿠키로만 주고받는다. 웹 코드는 토큰을 읽지 못한다. 로그인 상태는 \`GET /api/me\`로 확인한다.

| 쿠키 | 내용 | 속성 | 설정되는 때 |
|---|---|---|---|
| \`${ACCESS_COOKIE}\` | access token(JWT, 지갑 주소만 담음) | \`HttpOnly; Secure; SameSite=Strict; Path=${ACCESS_COOKIE_PATH}; Max-Age=900\`(설정값 \`ACCESS_TOKEN_TTL\`, 기본 15분) | 로그인, 갱신 |
| \`${REFRESH_COOKIE}\` | refresh token(JWT, 지갑 주소와 jti) | \`HttpOnly; Secure; SameSite=Strict; Path=${REFRESH_COOKIE_PATH}; Max-Age=604800\`(설정값 \`REFRESH_TOKEN_TTL\`, 기본 7일) | 가입한 지갑의 로그인, 가입, 갱신 |

- \`${REFRESH_COOKIE}\`는 Path 때문에 \`${REFRESH_COOKIE_PATH}/*\` 요청에만 실린다.
- 가입 전 지갑은 로그인해도 \`${ACCESS_COOKIE}\`만 받는다. 가입(\`POST /api/me\`)하면 \`${REFRESH_COOKIE}\`를 받는다. 가입 전에 access가 만료되면 다시 로그인한다.
- refresh는 사용자당 1개다. 새 로그인이 이전 것을 덮어쓴다. 서버에는 SHA-256 해시만 저장한다.
- 삭제는 같은 이름·Path에 빈 값과 \`Expires=Thu, 01 Jan 1970 00:00:00 GMT\`로 한다(로그아웃, 갱신 실패).
- Secure 쿠키지만 \`http://localhost\`·\`http://127.0.0.1\`에서는 브라우저가 저장·전송한다(Chromium 확인).

## 토큰 갱신

- access가 없거나 만료·위조면 로그인이 필요한 경로가 \`unauthenticated\`(401)를 돌려준다. 웹은 이 코드일 때만 \`POST /api/auth/refresh\`를 시도한다. 갱신은 브라우저 안 모든 탭에서 하나씩 처리한다(Web Locks). 락을 얻으면 원 요청을 먼저 다시 보내고, 또 \`unauthenticated\`면 갱신 후 다시 보낸다.
- 갱신이 \`refresh-token-invalid\`(401)면 로그인 화면으로 간다. 이때 서버는 그 사용자의 refresh를 무효로 하고 두 쿠키를 지운다.
- 로그인 실패(\`nonce-invalid\`, \`signature-invalid\`)도 401이지만 갱신 대상이 아니다. 상태 코드가 아니라 code로 구분한다.

## 권한

| 권한 | 조건 | 아니면 |
|---|---|---|
| 로그인 | 유효한 \`${ACCESS_COOKIE}\` | \`unauthenticated\`(401) |
| 가입 | 로그인 + 가입을 마친 사용자 | \`not-registered\`(403) |
| 관리자 | 가입 + 컨트랙트의 관리자. 요청마다 컨트랙트에서 읽는다(토큰·DB에 역할 없음) | \`admin-required\`(403) |

## 오류

오류 응답은 RFC 9457 problem details(\`${PROBLEM_CONTENT_TYPE}\`)다. 표준 멤버 \`type\`(\`${PROBLEM_TYPE_PREFIX}<code>\`)·\`title\`·\`status\`·\`detail\`(있을 때)·\`instance\`(요청 경로)에 확장 멤버 \`code\`와 \`errors\`(입력 검증 항목, \`validation-failed\`일 때)를 더한다. 웹은 \`code\`로 분기한다.

${problemTable()}

어느 경로에서나 날 수 있는 \`malformed-request\`·\`not-found\`·\`payload-too-large\`·\`unsupported-media-type\`·\`internal-error\`는 경로별 응답에 따로 적지 않는다.`;
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("ERBDI API")
    .setVersion("0.3.0")
    .setDescription(description())
    .addCookieAuth(
      ACCESS_COOKIE,
      { type: "apiKey", in: "cookie", description: "access token 쿠키. 로그인·갱신이 설정한다." },
      ACCESS_COOKIE,
    )
    .addCookieAuth(
      REFRESH_COOKIE,
      {
        type: "apiKey",
        in: "cookie",
        description: `refresh token 쿠키. Path=${REFRESH_COOKIE_PATH}라 갱신·로그아웃 요청에만 실린다.`,
      },
      REFRESH_COOKIE,
    )
    .build();
  return SwaggerModule.createDocument(app, config);
}
