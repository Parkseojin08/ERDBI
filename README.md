# ERBDI

장비 대여 신청 1건마다 양도할 수 없는 디지털 배지(대여권)를 발급하고, 발급·수령·반납을 각 역할의 지갑 서명으로 로컬 이더리움 개발 네트워크에 기록하는 서비스.

## 구조

| 위치 | 내용 |
|---|---|
| `packages/contracts` | 스마트 컨트랙트, Hardhat 3 노드 |
| `apps/api` | 백엔드 API (NestJS) |
| `apps/collector` | 이벤트 수집기 |
| `apps/web` | 웹 앱 (Vite·React) |
| `db` | 마이그레이션(`db/migrations`), 확인 스크립트(`db/checks`), 실행기(`db/scripts`) |

## 폴더 규칙

소스 폴더(`apps/*/src`, `packages/shared/src`)에 적용한다. 컨트랙트(`packages/contracts`)는 Hardhat 관례를, `db`는 `migrations`·`checks`·`scripts` 구분을 따른다. `db`는 마이그레이션 실행기 작업 공간이라 루트에 둔다.

1. 테스트는 대상 파일 옆에 둔다. 단위 테스트는 `<대상>.test.ts`, API 경로 테스트는 `<주제>.http.test.ts`다. DB·노드가 필요한 통합 테스트는 앱의 `test/`에 두고, src 안 테스트와 같은 파일 이름을 쓰지 않는다(예: `test/chain.service.hardhat.test.ts`).
2. 단위는 이름이 같은 파일 묶음이다. 파일 이름의 첫 `.` 앞이 같은 파일과, 그 단위를 돕는 `<이름>-<역할>` 파일(`photo-lightbox-view.tsx`, `menu-icon.tsx`, `signup-form.tsx`)이 한 단위다. 다른 대상을 가리키는 이름은 앞부분이 같아도 따로다(수집기 `db/badge-event.ts`는 `badge_event` 테이블).
3. 구현 파일과 CSS 모듈이 합쳐 2개 이상인 단위만 단위 이름의 하위 폴더로 묶는다. 테스트는 세지 않는다. 두 번째 구현 파일을 만들 때 폴더를 만들고, 1개로 줄면 푼다.
4. 기능 이름과 같은 파일(`auth/auth.controller.ts`, `users/users-admin.controller.ts`)은 기능 폴더 바로 아래에 둔다.
5. 종류 폴더(`dto/`, `guards/`, `components/ui/`, `testing/`) 안은 나누지 않는다.
6. 폴더의 대표 파일은 폴더 이름을 쓴다(`components/page/page.tsx`). `index.ts` 배럴은 쓰지 않는다. `packages/shared/src/index.ts`만 패키지 입구라 예외다.
7. import는 상대 경로에 확장자(`.ts`, `.tsx`, `.module.css`)를 붙인다. 경로 별칭은 쓰지 않는다. 깊이는 `src` 아래 3단계까지다.
8. 이름은 kebab-case다. 화면 CSS 모듈은 화면 파일 이름을 따른다(`routes/equipment-detail/equipment-detail.module.css`). 테스트 도우미 폴더는 `src/testing/`이다.

예:

- `components/photo-lightbox/`: 구현 3개(`photo-lightbox.ts`, `photo-lightbox-view.tsx`, `photo-lightbox.module.css`)와 테스트.
- `features/auth/me.ts`와 `me.test.ts`: 구현 1개라 폴더 없이 `features/auth/` 바로 아래.
- API 경로를 더하며 `equipment-export.service.ts`와 `equipment-export.http.test.ts`를 만들면 `equipment/` 바로 아래에 둔다. 같은 이름의 구현이 하나 더 생기면 그때 `equipment/equipment-export/`로 묶는다.

### 앱 안 배치

| 앱 | 배치 |
|---|---|
| api | NestJS 기능 폴더(`<기능>/<기능>.controller·service·module·repository.ts`, `dto/`). `src/main.ts` 진입점, `app/` 모듈 조립, `openapi/` 명세 생성, `infra/` 노드·DB·R2 연결, `common/` 공용 처리, `testing/` 단위 테스트 도우미 |
| web | 계층을 먼저 나누고 계층 안은 기능별이다. `routes/` 화면, `components/` 여러 화면이 쓰는 부품(`ui/`는 공용 CSS 모듈), `features/<기능>/` 화면 밖 로직, `lib/` API 클라이언트·스키마·공용 함수, `tx/` 트랜잭션 처리 중 표시, `wallet/` 지갑 연결. `src/` 바로 아래는 진입점, 라우터와 그 검색 직렬화, 전역 스타일 |
| collector | 처리 단계별이다. `chain/` 노드 읽기, `apply/` 이벤트 반영, `sync/` 시작·복구·재수집, `db/` 테이블 접근, `pipeline/`, `lock/`. 설정·실행(`config.ts`, `runtime.ts`, `cli.ts`, `main.ts`)은 `src/` 바로 아래 |
| shared | 평평하게 둔다. 밖에서는 `@erbdi/shared`로만 가져온다 |

### 같은 개념의 앱별 위치

| 개념 | api | collector | web |
|---|---|---|---|
| 트랜잭션 판정·처리 중 표시 | `transactions/` | - | `tx/` |
| 노드 읽기 | `infra/chain/chain.service.ts` | `chain/client.ts` | 읽지 않는다(값은 API에서 받는다) |
| DB 접근 | `<기능>/*.repository.ts` | `db/*.ts` | - |
| 공용 처리 | `common/` | - | `lib/` |
| 테스트 도우미 | `src/testing/`, 통합 `test/support.ts` | 통합 `test/support.ts` | `src/testing/` |

### API 경로·형식을 바꿀 때 함께 고칠 곳

- `npm run api:openapi`로 `apps/api/openapi.json`을 다시 만들고 `apps/web/src/lib/api-schema.ts`를 맞춘다. 일치는 api·web 테스트가 검사한다.
- 가짜 저장소 `apps/api/src/testing/fakes.ts`.
- 새 컨트롤러면 `apps/api/src/common/cache-control.test.ts`의 컨트롤러 목록.
- DB 컬럼이면 `db/migrations/`의 새 번호 파일(마지막 번호 + 1. 0003은 비어 있다)과 `db/checks/table-list-checks.sql`.

## API

- 명세: `apps/api/openapi.json` (요청·응답 필드, 오류 코드, 쿠키 속성, 로그인 메시지 형식)
- 실행 순서: `npm run db:migrate` → `npm run node` → `npm run contract:deploy` → `npm run api` → `npm run web`
- 웹 개발 서버는 `/api`를 경로 그대로 `http://127.0.0.1:3000`으로 전달한다. 웹은 `WEB_ORIGIN`(기본 `http://localhost:5173`)으로 연다.

## 요구 사항

- Node.js 24 이상, npm 11
- PostgreSQL 18 이상

## 설정값

`.env.example`을 같은 폴더의 `.env`로 복사해 값을 채운다. `.env`는 커밋하지 않는다.

- 루트 `.env`: 노드 주소, 체인 ID, 컨트랙트 주소, `DATABASE_URL`
- `apps/api/.env`, `apps/collector/.env`, `apps/web/.env`: 구성 요소별 값

## 명령

```sh
npm install
npm run typecheck      # 전체 타입 검사 (TypeScript 7)
npm run lint           # Biome check(린트·import 정렬) + oxlint --type-aware
npm run format         # Biome 포맷·import 정렬 (검사만: npm run format:check)
npm run test           # 컨트랙트(Hardhat: Solidity·node:test) + Vitest 단위 테스트 (DB·노드 불필요)
npm run test:integration  # API 통합 테스트: 실제 PostgreSQL + 노드(배포까지 마친 상태) 필요
npm run node           # Hardhat 노드 (127.0.0.1:8545, 체인 ID 31337)
npm run node:check     # 노드 확인: 체인 ID 0x7a69, 해시 소문자, 대문자 해시 영수증 조회 (시험 전송 1건)
npm run contract:deploy  # 0번 계정 첫 트랜잭션으로 ErbdiBadge 배포 + 1번 계정 관리자 등록 (노드 시작 직후 1회)
npm run contract:abi   # 컴파일 후 packages/contracts/src/abi.ts 다시 생성 (@erbdi/contracts)
npm run db:migrate     # 마이그레이션 적용
npm run db:check       # DB 테이블 목록 5절 확인 항목 실행 (데이터 남기지 않음)
npm run db:reset -- --yes  # 개발용 초기화 (테이블·데이터 삭제)
npm run r2:check       # R2 쓰기·읽기·삭제 시험
npm run api            # API 빌드(apps/api/dist) 후 실행 (http://127.0.0.1:3000/api)
npm run api:openapi    # apps/api/openapi.json 다시 생성 (경로·DTO를 바꾼 뒤. 동기화는 테스트가 검사)
npm run api:auth-check # 떠 있는 API에 로그인·가입·갱신·로그아웃 흐름 확인 (Hardhat 1·3번 계정 서명, 시험 행은 지움)
npm run web            # 웹 개발 서버 (http://localhost:5173 고정. 127.0.0.1로 열면 API가 Origin을 거부한다)
```
