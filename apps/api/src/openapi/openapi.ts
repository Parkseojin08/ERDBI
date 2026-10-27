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
} from "../auth/auth.cookies.ts";
import { PROBLEM_CONTENT_TYPE, PROBLEM_TYPE_PREFIX, PROBLEMS } from "../common/problem/problem.ts";

function problemTable(): string {
  const rows = Object.entries(PROBLEMS)
    .toSorted(([a, x], [b, y]) => x.status - y.status || a.localeCompare(b))
    .map(([code, { status, title }]) => `| \`${code}\` | ${status} | ${title} |`);
  return ["| code | 상태 | 뜻 |", "|---|---|---|", ...rows].join("\n");
}

function description(): string {
  return `ERBDI 백엔드 API. 모든 경로는 \`/api\` 아래에 있다. 요청·응답 본문은 JSON이다(장비 등록·수정 요청은 multipart/form-data, 장비 사진 응답은 사진 바이트).

## 공통

- 웹은 API를 같은 출처로 부른다(개발 중에는 Vite proxy가 \`/api\`를 경로 그대로 API로 전달). CORS 헤더는 내보내지 않는다.
- **Origin 확인**: GET·HEAD·OPTIONS가 아닌 요청은 \`Origin\` 헤더가 웹 주소(설정값 \`WEB_ORIGIN\`, 기본 \`http://localhost:5173\`)와 글자 그대로 같아야 한다. 다르거나 없으면 \`origin-not-allowed\`(403). 브라우저가 붙이는 값을 그대로 두면 된다. 웹을 \`http://127.0.0.1:5173\`으로 열면 \`WEB_ORIGIN\`과 달라 거부된다.
- 지갑 주소는 응답에서 항상 소문자다.
- JSON 본문을 받는 경로는 \`Content-Type: application/json\`(문자 집합 지정 가능)만 받는다. 본문이 있는데 Content-Type이 없거나 다른 형식(\`text/plain\`, \`application/x-www-form-urlencoded\` 등)이면 \`unsupported-media-type\`(415)이다. 로그인·권한 확인이 먼저다.
- 요청 본문에 정의되지 않은 필드가 있으면 \`validation-failed\`다.
- 성공 응답에는 \`Cache-Control: no-store\`가 붙는다.

## 장비·신청

- 식별자(\`equipment.id\`·\`request.id\`)는 10진수 문자열이다(온체인에 기록하는 값). 경로의 \`{id}\`가 이 형식이 아니면 \`not-found\`다.
- 목록은 페이지 번호 + 크기로 나눈다: 쿼리 \`page\`(기본 1)·\`size\`(기본 20, 최대 100), 응답 \`{ items, total, page, size }\`.
- 장비 등록·수정은 \`multipart/form-data\`다. 텍스트 필드 \`name\`, 파일 필드 \`photo\`(1개, 선택). 다른 필드나 파일이 있으면 \`validation-failed\`다. 권한(관리자)을 먼저 확인하고 본문을 읽는다.
- 사진은 JPEG·PNG·WebP만 받는다. 형식은 요청이 적은 Content-Type·파일 이름이 아니라 파일 앞부분으로 판단한다(\`photo-type-unsupported\`). 크기는 설정값 \`PHOTO_MAX_BYTES\`(기본 5242880바이트) 이하다(\`photo-too-large\`). 빈 파일은 \`validation-failed\`다.
- 사진 주소는 \`/api/equipment/{id}/photo\`다. 장비 응답의 \`hasPhoto\`가 true일 때만 있다. 쿠키 인증이 필요하므로 웹은 같은 출처의 \`<img src>\`로 쓴다. 응답은 \`Cache-Control: no-store\`다.
- 사진 교체는 새 객체 저장 → DB 갱신 → 이전 객체 삭제 순서다. 사진 삭제·장비 삭제는 없다.
- 대여 불가 장비(수령 전 승인·대여 중인 배지가 있는 장비, 또는 관리자가 사용 중지한 장비)는 신청할 수 없다: \`equipment-unavailable\`(409). 사용 중지는 DB로 판정한다. 배지는 DB 사본(장비 목록의 \`available\`과 같은 판정)이 대여 불가일 때 컨트랙트의 장비별 유효 대여권으로 다시 확인하고, 컨트랙트에 유효 대여권이 없으면 신청을 받는다(사본과 다르면 컨트랙트 기준). 이 재확인에서 노드를 읽지 못하면 \`chain-unavailable\`(503)이다. 대여자에게는 불가 사유를 나누지 않는다.
- 장비 사용 중지(관리자, \`POST /api/equipment/{id}/suspend\`·\`/resume\`): 사용 중지 장비는 모든 역할의 목록·상세에 남고 \`available\`이 false다. 사용 중지 여부 \`suspended\`는 관리자 응답(\`Equipment\`·\`EquipmentAdminPage\`·\`EquipmentAdminListItem\`·\`EquipmentAdminDetail\`)에만 있다. 대여자 응답(\`EquipmentPage\`·\`EquipmentListItem\`·\`EquipmentDetail\`)에는 이 필드가 없다(대여자는 대여 가능·불가만 본다). 장비 목록·상세는 요청마다 컨트랙트에서 관리자 여부를 읽어 응답 모양을 정한다. 신청은 대여 불가와 같은 \`equipment-unavailable\`(409)로 거부하고, 관리자 전용인 발급 입력 조회만 \`equipment-suspended\`(409)로 거부한다. 컨트랙트에 유효 대여권이 있는 장비는 중지할 수 없다(\`equipment-badge-active\`, 409). 중지 여부는 DB에만 있고 컨트랙트는 모르므로 API 사전 검사다. 장비 행·사진은 지우지 않는다.
- 사람당 같은 장비에 진행 중인 신청은 1건이다(\`request-in-progress\`, 409). 진행 중은 배지가 없는 신청(\`REQUESTED\`) 또는 배지 상태 \`ISSUED\`·\`RENTED\`이고, \`RETURNED\`면 다시 신청할 수 있다. 판정 순서는 장비 없음(\`not-found\`) → 사용 중지(\`equipment-unavailable\`) → 진행 중 신청(\`request-in-progress\`) → 대여 불가(\`equipment-unavailable\`·\`chain-unavailable\`)다. 판정과 생성을 한 트랜잭션에서 잠가 동시 요청도 하나만 만든다. 반려·취소가 없어 발급되지 않은 신청이 남아 있으면 계속 거부된다.
- 신청 상태는 \`REQUESTED\`(배지 없음)·\`ISSUED\`·\`RENTED\`·\`RETURNED\`다. 배지 사본으로 계산한다. 신청 반려·취소는 없다.
- 신청 목록은 관리자면 전체, 대여자면 본인 신청만 돌려준다.
- R2를 읽거나 쓰지 못하면 \`storage-unavailable\`(503)이다.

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
| 주소 | 서명하는 지갑 주소. EIP-55 대소문자로 적는다 | \`signature-invalid\` |
| statement(선택) | 넣는다면 EIP-4361이 허용하는 ASCII 문자만 쓴다. 웹은 넣지 않는다 | - |
| URI | 출처가 웹 주소와 같은 URL, 예: \`http://localhost:5173\` (\`window.location.origin\`) | \`siwe-domain-mismatch\` |
| Version | \`1\` | \`siwe-message-invalid\` |
| Chain ID | \`31337\`(설정값 \`CHAIN_ID\`) | \`siwe-chain-mismatch\` |
| Nonce | \`POST /api/auth/nonce\`의 nonce. 1회용, 수명은 설정값 \`NONCE_TTL\`(기본 5분) | \`nonce-invalid\` |
| Issued At | 필수. RFC 3339 날짜·시각, 예: \`2026-10-12T00:00:00.000Z\` | \`siwe-message-invalid\` |
| Expiration Time·Not Before(선택) | RFC 3339 날짜·시각. 있으면 지금이 그 범위 안이어야 한다 | \`siwe-message-invalid\` |

절차: \`POST /api/auth/nonce\` → 메시지 작성 → 지갑 서명 → \`POST /api/auth/login\`에 메시지 원문과 서명 전송. API를 재시작하면 발급해 둔 nonce도 사라진다.

### 서버가 검증하는 것

클라이언트는 EIP-4361의 ABNF에 맞는 메시지를 보내야 한다. 서버는 아래 항목만 이 순서로 검사하고, 처음 걸린 항목의 code로 거부한다. ABNF 전체 적합성은 검사하지 않는다.

1. 본문 형식: \`message\`는 1~2000자 문자열, \`signature\`는 \`0x\` + 16진수 130자. 아니면 \`validation-failed\`.
2. 필수 항목을 읽을 수 있는지(\`siwe-message-invalid\`): 줄바꿈은 LF. 첫 줄이 \`<도메인> wants you to sign in with your Ethereum account:\`이고, 다음 줄이 \`0x\` + 16진수 40자인 주소이며, \`URI\`·\`Version\`·\`Chain ID\`(숫자)·\`Nonce\`(영문자·숫자)·\`Issued At\` 줄이 이 순서로 이어진다. Version은 \`1\`, Issued At은 RFC 3339 날짜·시각(\`T\`와 \`Z\` 또는 \`+09:00\` 꼴의 시간대 필수)이어야 한다.
3. Nonce(\`nonce-invalid\`): 이 API 프로세스가 발급했고, 만료 전이며, 아직 쓰지 않은 값. 2번을 통과한 요청의 nonce는 이 검사에서 지워지므로 그 뒤 검사에서 거부돼도 다시 쓸 수 없다.
4. 도메인·URI(\`siwe-domain-mismatch\`): 첫 줄의 도메인이 웹 주소의 호스트(포트 포함)와 글자 그대로 같다. 첫 줄에 스킴(\`http://\`)이 있으면 웹 주소의 스킴과 같다. URI의 출처(스킴·호스트·포트)가 웹 주소와 같다(경로·쿼리는 보지 않는다).
5. Chain ID(\`siwe-chain-mismatch\`): 설정값 \`CHAIN_ID\`와 같다.
6. Expiration Time·Not Before(\`siwe-message-invalid\`): 있으면 RFC 3339 날짜·시각이어야 하고, 지금이 Expiration Time 이전이며 Not Before 이후(같은 시각 포함)다.
7. 서명(\`signature-invalid\`): 서명에서 복구한 주소가 메시지의 주소와 같다(EIP-191 \`personal_sign\`, 대소문자 구분 없이 비교). 컨트랙트 지갑 서명(ERC-1271)은 확인하지 않는다.

### 서버가 검증하지 않는 것

아래는 EIP-4361에 어긋나도 서버가 거부하지 않는다. 받아들인다는 뜻이지 보내도 된다는 뜻이 아니다.

- 주소의 EIP-55 대소문자: 모두 소문자·모두 대문자이거나 체크섬이 틀린 주소도 통과한다. 서버는 주소를 소문자로 바꿔 토큰·DB·응답에 쓴다.
- statement의 문자 범위: ASCII가 아닌 문자가 있어도 통과한다. statement 내용은 쓰지 않는다.
- 정의되지 않은 줄: statement 자리나 메시지 끝에 다른 줄이 더 있어도 통과한다.
- Request ID·Resources의 값, URI에 쓴 문자(출처만 본다).
- Issued At의 값이 지금과 가까운지(형식만 본다). 로그인 메시지의 유효 시간은 nonce의 수명으로 정해진다.

## 쿠키

토큰은 쿠키로만 주고받는다. 웹 코드는 토큰을 읽지 못한다. 로그인 상태는 \`GET /api/me\`로 확인한다.

| 쿠키 | 내용 | 속성 | 설정되는 때 |
|---|---|---|---|
| \`${ACCESS_COOKIE}\` | access token(JWT, 지갑 주소만 담음) | \`HttpOnly; Secure; SameSite=Strict; Path=${ACCESS_COOKIE_PATH}; Max-Age=900\`(설정값 \`ACCESS_TOKEN_TTL\`, 기본 15분) | 로그인, 갱신 |
| \`${REFRESH_COOKIE}\` | refresh token(JWT, 지갑 주소, 토큰 식별자 jti, 세션 식별자 sid) | \`HttpOnly; Secure; SameSite=Strict; Path=${REFRESH_COOKIE_PATH}; Max-Age=604800\`(설정값 \`REFRESH_TOKEN_TTL\`, 기본 7일. 세션의 절대 만료가 더 가까우면 그때까지) | 가입한 지갑의 로그인, 가입, 갱신 |

- \`${REFRESH_COOKIE}\`는 Path 때문에 \`${REFRESH_COOKIE_PATH}/*\` 요청에만 실린다.
- 가입 전 지갑은 로그인해도 \`${ACCESS_COOKIE}\`만 받는다. 가입(\`POST /api/me\`)하면 \`${REFRESH_COOKIE}\`를 받는다. 가입 전에 access가 만료되면 다시 로그인한다.
- 로그인(가입) 1번이 세션 1개다. 같은 지갑으로 여러 브라우저·기기에서 동시에 로그인할 수 있고, 세션마다 refresh가 따로 있다. 서버에는 SHA-256 해시만 저장한다.
- 세션 만료는 두 가지다. 유휴 만료는 회전할 때마다 \`REFRESH_TOKEN_TTL\`(기본 7일)만큼 늘어나고, 절대 만료는 로그인한 때부터 \`REFRESH_ABSOLUTE_TTL\`(기본 30일)로 고정이다. 절대 만료가 지나면 갱신이 거부되어 지갑 서명으로 다시 로그인한다.
- 로그아웃은 그 브라우저의 세션만, 탈퇴는 그 사용자의 모든 세션을 끝낸다.
- 삭제는 같은 이름·Path에 빈 값과 \`Expires=Thu, 01 Jan 1970 00:00:00 GMT\`로 한다(로그아웃, 갱신 실패).
- Secure 쿠키지만 \`http://localhost\`·\`http://127.0.0.1\`에서는 브라우저가 저장·전송한다(Chromium 확인).

## 토큰 갱신

- access가 없거나 만료·위조면 로그인이 필요한 경로가 \`unauthenticated\`(401)를 돌려준다. 웹은 이 코드일 때만 \`POST /api/auth/refresh\`를 시도한다. 갱신은 브라우저 안 모든 탭에서 하나씩 처리한다(Web Locks). 락을 얻으면 원 요청을 먼저 다시 보내고, 또 \`unauthenticated\`면 갱신 후 다시 보낸다.
- 갱신이 \`refresh-token-invalid\`(401)면 로그인 화면으로 간다. 이때 서버는 그 세션의 refresh를 무효로 하고 두 쿠키를 지운다. 같은 지갑의 다른 브라우저·기기 세션은 영향을 받지 않는다.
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
    .setVersion("0.4.0")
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
