import { defineConfig } from "vitest/config";

// 단위 테스트: 소스 옆의 *.test.ts와 test/http/의 경로 테스트. DB·노드 없이 돈다(구현 계획 4.2).
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/http/**/*.test.ts"],
  },
});
