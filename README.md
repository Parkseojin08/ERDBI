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
npm run test           # 컨트랙트(Hardhat: Solidity·node:test) + Vitest
npm run node           # Hardhat 노드 (127.0.0.1:8545, 체인 ID 31337)
npm run node:check     # 노드 확인: 체인 ID 0x7a69, 해시 소문자, 대문자 해시 영수증 조회 (시험 전송 1건)
npm run contract:deploy  # 0번 계정 첫 트랜잭션으로 ErbdiBadge 배포 + 1번 계정 관리자 등록 (노드 시작 직후 1회)
npm run contract:abi   # 컴파일 후 packages/contracts/src/abi.ts 다시 생성 (@erbdi/contracts)
npm run db:migrate     # 마이그레이션 적용
npm run db:check       # DB 테이블 목록 5절 확인 항목 실행 (데이터 남기지 않음)
npm run db:reset -- --yes  # 개발용 초기화 (테이블·데이터 삭제)
npm run r2:check       # R2 쓰기·읽기·삭제 시험
```
