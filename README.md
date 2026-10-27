# ERBDI

장비 대여권을 양도할 수 없는 디지털 배지로 발급하고, 발급·수령·반납을 블록체인에 기록하는 서비스.

## 1. 개요

- 장비 대여 신청 1건마다 양도할 수 없는 디지털 배지(대여권)를 발급한다. 발급·수령·반납은 각 역할(관리자·대여자)의 지갑 서명으로 로컬 이더리움 개발 네트워크에 기록한다.
- 대여 규칙(관리자 권한, 장비별 중복 대여, 상태 전환)은 스마트 컨트랙트(블록체인 위에서 실행되는 프로그램)가 강제한다. 이벤트 수집기가 체인 기록을 DB로 옮기고, 웹은 API가 주는 값만 보여 준다. API와 수집기는 서명하지 않는다.
- 범위: 로컬 이더리움 개발 네트워크와 시험용 지갑.
- 범위 밖: 공개 네트워크 배포, 실제 장비 운영.

## 2. 구성

npm workspaces(한 저장소의 여러 패키지를 함께 설치·실행하는 npm 기능)로 묶여 있다. `apps/`는 실행하는 프로그램, `packages/`는 가져다 쓰는 코드다.

| 폴더 | 역할 | 주요 기술 |
|---|---|---|
| `packages/contracts` | 스마트 컨트랙트(ErbdiBadge), 로컬 노드, 배포 스크립트 | Solidity, ERC-721 + ERC-5192(양도 불가 표시), Hardhat 3 |
| `packages/shared` | 앱들이 함께 쓰는 형식·함수(`@erbdi/shared`) | TypeScript |
| `apps/api` | 백엔드 API | NestJS, viem, PostgreSQL, Cloudflare R2(사진 저장) |
| `apps/collector` | 이벤트 수집기: 컨트랙트 이벤트를 읽어 DB에 반영 | TypeScript, viem, PostgreSQL |
| `apps/web` | 웹 앱 | Vite, React, wagmi(지갑 연결), TanStack Query·Router |
| `db` | 마이그레이션(`db/migrations`), 확인 스크립트(`db/checks`), 실행기(`db/scripts`) | PostgreSQL, SQL |

- API 명세는 `apps/api/openapi.json`이다. 요청·응답 필드, 오류 코드, 쿠키 속성, 로그인 메시지 형식이 들어 있다.
- 공통 도구: TypeScript 7, Biome(포맷·린트), oxlint(린트), Vitest(테스트).

## 3. 시작하기

### 3.1 요구 사항

- Node.js 24 이상, npm 11
- PostgreSQL 18 이상
- 웹에서 서명하려면 브라우저 지갑 MetaMask가 필요하다. 시험용 별도 브라우저 프로필에서 쓴다.

### 3.2 설치

```sh
npm install
```

### 3.3 설정값(.env)

각 폴더의 `.env.example`을 같은 폴더의 `.env`로 복사해 값을 채운다. `.env`는 커밋하지 않는다.

| 파일 | 담는 값 |
|---|---|
| 루트 `.env` | 노드 주소(`RPC_HTTP_URL`, `RPC_WS_URL`), 체인 ID(`CHAIN_ID`), 컨트랙트 주소(`CONTRACT_ADDRESS`), `DATABASE_URL` |
| `apps/api/.env` | API 포트(`API_PORT`), 웹 주소(`WEB_ORIGIN`), 토큰 비밀값·유효 시간(`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` 등), R2 접속값(`R2_*`), 사진 크기 상한(`PHOTO_MAX_BYTES`) |
| `apps/collector/.env` | 수집기 값(확정 블록 수, 점검·재연결 간격 등) |
| `apps/web/.env` | 웹 값(처리 중 확인 간격, 컨트랙트 주소) |

- 컨트랙트는 0번 계정의 첫 트랜잭션으로 배포하므로 주소가 늘 `0x5fbdb2315678afecb367f032d93f642f64180aa3`이다. 루트 `.env.example`에 이 값이 들어 있다.
- Hardhat 기본 계정: 0번은 관리 권한(지갑에 넣지 않음), 1번은 관리자, 2번은 추가 관리자, 3번부터 대여자다. 기본 계정 키는 공개된 키라 로컬에서만 쓴다.

### 3.4 실행 순서

1. `npm run db:migrate`: 마이그레이션을 적용한다.
2. `npm run node`: Hardhat 노드(로컬 이더리움 노드)를 띄운다. `127.0.0.1:8545`(HTTP·WebSocket), 체인 ID 31337.
3. `npm run contract:deploy`: 노드를 띄운 직후 1회 실행한다. 0번 계정 첫 트랜잭션으로 ErbdiBadge를 배포하고 1번 계정을 관리자로 등록한다.
4. `npm run collector`: 이벤트 수집기를 띄운다.
5. `npm run api`: API를 빌드(`apps/api/dist`)하고 띄운다. `http://127.0.0.1:3000/api`.
6. `npm run web`: 웹 개발 서버를 띄운다. 브라우저에서 `http://localhost:5173`으로 연다.

- 웹 개발 서버는 `/api`를 경로 그대로 `http://127.0.0.1:3000`으로 전달한다.
- 웹은 `WEB_ORIGIN`(기본 `http://localhost:5173`)으로 연다. `127.0.0.1`로 열면 API가 Origin(요청을 보낸 사이트 주소)을 거부한다.
- 노드를 다시 띄우면 체인이 처음 상태로 돌아간다. 3번(배포)부터 다시 하고, MetaMask에서 계정마다 활동·nonce 기록을 지운다.

## 4. 자주 쓰는 명령

모두 저장소 루트에서 실행한다.

### 4.1 실행

| 명령 | 하는 일 |
|---|---|
| `npm run node` | Hardhat 노드(`127.0.0.1:8545`, 체인 ID 31337) |
| `npm run contract:deploy` | 0번 계정 첫 트랜잭션으로 ErbdiBadge 배포 + 1번 계정 관리자 등록(노드 시작 직후 1회) |
| `npm run collector` | 수집기 실행. 수동 절차는 수집기를 멈춘 뒤 `npm run collector -- --restore-badge <배지 ID>`(상태 복구), `npm run collector -- --rescan <시작 블록>-<끝 블록>`(이력 재수집) |
| `npm run api` | API 빌드(`apps/api/dist`) 후 실행(`http://127.0.0.1:3000/api`) |
| `npm run web` | 웹 개발 서버(`http://localhost:5173` 고정. `127.0.0.1`로 열면 API가 Origin을 거부한다) |

### 4.2 DB·R2

| 명령 | 하는 일 |
|---|---|
| `npm run db:migrate` | 마이그레이션 적용 |
| `npm run db:check` | DB 확인 항목 실행(설계 문서 "DB 테이블 목록" 5절. 데이터를 남기지 않는다) |
| `npm run db:reset -- --yes` | 개발용 초기화(테이블·데이터 삭제) |
| `npm run r2:check` | R2 쓰기·읽기·삭제 시험 |
| `npm run r2:cleanup` | 어느 장비도 가리키지 않는 R2 사진 목록을 보인다. `-- --yes`를 붙여야 지우고, 지운 사진은 되돌릴 수 없다. 기준 시간은 `--older-than`(기본 24h) |

### 4.3 개발·확인

| 명령 | 하는 일 |
|---|---|
| `npm run typecheck` | 전체 타입 검사(TypeScript 7) |
| `npm run lint` | Biome check(린트·import 정렬) + oxlint --type-aware |
| `npm run format` | Biome 포맷·import 정렬 |
| `npm run format:check` | 포맷 검사만 |
| `npm run test` | 단위 테스트(6절) |
| `npm run test:integration` | 통합 테스트(6절) |
| `npm run node:check` | 노드 확인: 체인 ID 0x7a69, 해시 소문자, 대문자 해시 영수증 조회(시험 전송 1건) |
| `npm run contract:abi` | 컴파일 후 `packages/contracts/src/abi.ts` 다시 생성(`@erbdi/contracts`) |
| `npm run contract:send-tx` | 시험 트랜잭션(발급·수령·반납) 보내기. 동작은 환경 변수(`SEND_TX_ACTION=issue\|receive\|return` 등)로 정한다. 개발자 실행용 |
| `npm run api:openapi` | `apps/api/openapi.json` 다시 생성(경로·DTO를 바꾼 뒤. 일치는 테스트가 검사) |
| `npm run api:auth-check` | 떠 있는 API에 로그인·가입·갱신·로그아웃 흐름 확인(Hardhat 1·3번 계정 서명, 시험 행은 지움) |
| `npm run api:stage4-check` | 떠 있는 API로 장비·신청 동작 확인(PostgreSQL·노드·R2 필요. 0번 계정으로 관리자 해제·재등록 트랜잭션을 보낸다) |
| `npm run api:stage6-check` | 떠 있는 API·수집기로 발급·수령·반납 흐름의 API 쪽 확인(만든 사용자·장비·신청은 끝에 지운다) |

## 5. 폴더 규칙

소스 폴더(`apps/*/src`, `packages/shared/src`)와 API 경로 테스트 폴더(`apps/api/test/http`)에 적용한다. 컨트랙트(`packages/contracts`)는 Hardhat 관례를, `db`는 `migrations`·`checks`·`scripts` 구분을 따른다. `db`는 마이그레이션 실행기 작업 공간이라 루트에 둔다.

### 5.1 규칙

1. 테스트는 대상 파일 옆에 둔다. 단위 테스트는 `<대상>.test.ts`다. 한 대상을 나눠 검사하면 `<대상>-<측면>.test.ts`(예: `api-client-equipment.test.ts`)다. API 경로 테스트는 `apps/api/test/http/<폴더>/<주제>.http.test.ts`에 둔다. `<폴더>`는 검사하는 경로가 있는 `src`의 폴더 이름을 따른다(`auth/`, `common/`, `equipment/` 등). DB·노드 없이 `npm test`로 돈다. DB·노드가 필요한 통합 테스트는 앱의 `test/`(`test/http/` 밖)에 두고, src 안 테스트와 같은 파일 이름을 쓰지 않는다(예: `test/chain.service.hardhat.test.ts`).
2. 단위는 이름이 같은 파일 묶음이다. 파일 이름의 첫 `.` 앞이 같은 파일과, 그 단위를 돕는 `<이름>-<역할>` 파일(`photo-lightbox-view.tsx`, `menu-icon.tsx`, `signup-form.tsx`)이 한 단위다. 다른 대상을 가리키는 이름은 앞부분이 같아도 따로다(수집기 `db/badge-event.ts`는 `badge_event` 테이블).
3. 구현 파일과 CSS 모듈이 합쳐 2개 이상인 단위만 단위 이름의 하위 폴더로 묶는다. 테스트는 세지 않는다. 두 번째 구현 파일을 만들 때 폴더를 만들고, 1개로 줄면 푼다.
4. 기능 이름과 같은 파일(`auth/auth.controller.ts`, `users/users-admin.controller.ts`)은 기능 폴더 바로 아래에 둔다.
5. 종류 폴더(`dto/`, `guards/`, `components/ui/`, `testing/`) 안은 나누지 않는다.
6. 폴더의 대표 파일은 폴더 이름을 쓴다(`components/page/page.tsx`). `index.ts` 배럴(여러 파일을 다시 내보내는 입구 파일)은 쓰지 않는다. `packages/shared/src/index.ts`만 패키지 입구라 예외다.
7. import에는 확장자(`.ts`, `.tsx`, `.module.css`)를 붙인다. 웹은 상위 폴더를 `@/`(`apps/web/src/`) 별칭으로, 같은 폴더와 그 아래는 `./`로 가져온다(`src` 밖인 `vite.config.ts`만 `../`). 웹 밖은 별칭 없이 상대 경로다. 깊이는 `src` 아래 3단계까지다.
8. 이름은 kebab-case(소문자와 `-`)다. 화면 CSS 모듈은 화면 파일 이름을 따른다(`routes/equipment-detail/equipment-detail.module.css`). 테스트 도우미 폴더는 `src/testing/`이다.
9. 순환 import는 쓰지 않는다(oxlint `import/no-cycle`, 타입만 가져오는 import는 세지 않는다).
10. 웹은 위 계층만 아래 계층을 가져온다. `components/`는 `features/`·`routes/`를, `lib/`·`tx/`·`wallet/`·`testing/`은 `components/`·`features/`·`routes/`를, `features/`는 `routes/`를 가져오지 않는다(biome `noRestrictedImports`). 기능 폴더끼리는 서로 가져와도 된다.

### 5.2 예

- `components/photo-lightbox/`: 구현 3개(`photo-lightbox.ts`, `photo-lightbox-view.tsx`, `photo-lightbox.module.css`)와 테스트.
- `features/auth/me.ts`와 `me.test.ts`: 구현 1개라 폴더 없이 `features/auth/` 바로 아래.
- API 경로를 더하며 `equipment-export.service.ts`를 만들면 `src/equipment/` 바로 아래에, 경로 테스트 `equipment-export.http.test.ts`는 `test/http/equipment/`에 둔다. 같은 이름의 구현이 하나 더 생기면 그때 `src/equipment/equipment-export/`로 묶는다.

### 5.3 앱 안 배치

| 앱 | 배치 |
|---|---|
| api | NestJS 기능 폴더(`<기능>/<기능>.controller·service·module·repository.ts`, `dto/`). `src/main.ts` 진입점, `app/` 모듈 조립, `config/` 설정값 읽기·검사, `openapi/` 명세 생성, `infra/` 노드·DB·R2 연결, `common/` 공용 처리, `testing/` 단위 테스트 도우미 |
| web | 계층을 먼저 나누고 계층 안은 기능별이다. `routes/` 화면, `routes/root-layout/` 전체 틀, `components/` 여러 화면이 쓰는 기능 무관 부품(`ui/`는 공용 CSS 모듈), `features/<기능>/` 화면 밖 로직과 그 기능 전용 UI 부품(게이트·상태 태그 등), `lib/` API 클라이언트·스키마·공용 함수, `tx/` 트랜잭션 처리 중 표시, `wallet/` 지갑 연결. `src/` 바로 아래는 진입점, 라우터와 그 검색 직렬화, 전역 스타일 |
| collector | 처리 단계별이다. `chain/` 노드 읽기, `apply/` 이벤트 반영, `sync/` 시작·복구·재수집, `db/` 테이블 접근, `pipeline/`, `lock/`. 설정·실행(`config.ts`, `runtime.ts`, `cli.ts`, `main.ts`)은 `src/` 바로 아래 |
| shared | 평평하게 둔다. 밖에서는 `@erbdi/shared`로만 가져온다 |

### 5.4 같은 개념의 앱별 위치

| 개념 | api | collector | web |
|---|---|---|---|
| 트랜잭션 판정·처리 중 표시 | `transactions/` | - | `tx/` |
| 노드 읽기 | `infra/chain/chain.service.ts` | `chain/client.ts` | 읽지 않는다(값은 API에서 받는다) |
| DB 접근 | `<기능>/*.repository.ts` | `db/*.ts` | - |
| 공용 처리 | `common/` | - | `lib/` |
| 테스트 도우미 | `src/testing/`(경로 테스트 `test/http/`도 쓴다), 통합 `test/support.ts` | 통합 `test/support.ts` | `src/testing/` |

### 5.5 기존 예외(후속 정리 대상)

규칙 1의 테스트 이름을 따르지 않는 테스트다. 이름이 검사 대상을 가리키지 않는다.

| 테스트 | 실제로 검사하는 것 |
|---|---|
| web `src/router.test.ts` | 개발 서버 설정(`vite.config.ts`) |
| web `src/admin-routes.test.ts` | 관리자 화면 경로(`router.tsx`와 관리자 화면) |
| web `src/content-theme.test.ts` | `styles.css`의 본문 색 토큰 |
| web `routes/root-layout/sidebar-theme.test.ts` | `styles.css`의 사이드바 색 토큰, `root-layout.module.css` |
| web `routes/equipment-photo-field.test.ts` | 장비 등록·수정 화면(`equipment-edit.tsx`)의 사진 입력 줄 |
| web `features/requests/requests.test.ts` | `request-form.ts`, `status/status.ts` |
| web `tx/tx.test.ts` | `config.ts`, `storage.ts` |

대상이 파일 하나가 아닌 주제 검사 2개는 주제 이름을 쓴다: api `common/cache-control.test.ts`(여러 컨트롤러의 Cache-Control), collector `src/smoke.test.ts`(테스트 실행기 동작).

## 6. 테스트와 검사

### 6.1 단위 테스트와 검사

- `npm run test`: 컨트랙트 테스트(Hardhat: Solidity·node:test)와 Vitest 단위 테스트를 돌린다. DB와 노드가 없어도 돈다.
- `npm run typecheck`, `npm run lint`, `npm run format:check`: 타입·린트·포맷을 검사한다.
- 코드와 생성 파일의 일치도 테스트가 검사한다. API 경로·형식은 `apps/api/openapi.json`과, 웹 타입(`apps/web/src/lib/api-schema.ts`)은 `openapi.json`과, 컨트랙트 ABI(호출 형식 정의)는 `packages/contracts/src/abi.ts`와 맞아야 한다.

### 6.2 통합 테스트

- `npm run test:integration`: API와 수집기의 통합 테스트(각 앱 `test/`, API `test/http/` 제외)를 돌린다.
- 실제 PostgreSQL과, 배포까지 마친 노드가 필요하다(3.4절 1~3번).
- `badge`·`badge_event`·`sync_state` 테이블에 행이 있으면 수집기 통합 테스트와 API의 발급·수령·반납 흐름 테스트가 시작하지 않는다. 수집기를 멈추고 행을 지운 뒤 다시 실행한다.

### 6.3 API 경로·형식을 바꿀 때 함께 고칠 곳

- `npm run api:openapi`로 `apps/api/openapi.json`을 다시 만들고 `apps/web/src/lib/api-schema.ts`를 맞춘다. 일치는 api·web 테스트가 검사한다.
- 가짜 저장소 `apps/api/src/testing/fakes.ts`.
- 새 컨트롤러면 `apps/api/src/common/cache-control.test.ts`의 컨트롤러 목록.
- DB 컬럼이면 `db/migrations/`의 새 번호 파일(마지막 번호 + 1. 0003은 비어 있다)과 `db/checks/table-list-checks.sql`.

## 7. 참고

- 설계 문서(요구사항, 아키텍처, 컨트랙트·API·DB·수집기·지갑·웹 설계, 구현 계획)는 Notion에 있다. 이 저장소에는 두지 않는다.
- API 명세는 `apps/api/openapi.json`이다.
