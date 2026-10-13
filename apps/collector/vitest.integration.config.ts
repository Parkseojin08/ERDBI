import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { defineConfig } from "vitest/config";

// 통합 테스트: test/의 *.test.ts. 실제 PostgreSQL과 Hardhat 노드(배포까지 마친 상태)가 필요하다.
// 실행 전: npm run db:migrate, npm run node (배포는 이미 되어 있다).
// 설정값은 실행 때와 같이 루트 .env와 apps/collector/.env에서 읽는다(이미 있는 환경 변수가 우선).
for (const file of [
  join(import.meta.dirname, ".env"),
  join(import.meta.dirname, "../../.env"),
]) {
  if (existsSync(file)) {
    loadEnvFile(file);
  }
}

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // 같은 DB·노드를 쓰므로 파일을 차례로 돌린다.
    fileParallelism: false,
  },
});
