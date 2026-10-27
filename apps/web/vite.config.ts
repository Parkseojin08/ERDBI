import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// 개발 서버는 http://localhost:5173으로 연다. API의 Origin 검사(WEB_ORIGIN)와 로그인 메시지의
// 도메인이 이 주소와 글자 그대로 같아야 하므로 포트를 고정한다(strictPort).
export default defineConfig({
  plugins: [react()],
  // @/는 src/다(tsconfig.json의 paths와 같다). Vitest도 이 설정을 쓴다.
  resolve: {
    alias: [{ find: /^@\//, replacement: fileURLToPath(new URL("./src/", import.meta.url)) }],
  },
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: {
      // /api를 경로 그대로 API로 전달한다(웹 앱 설계 6절). 경로를 바꾸면 refresh 쿠키
      // (Path=/api/auth)가 실리지 않는다. changeOrigin은 쓰지 않는다.
      // target을 localhost로 쓰면 Windows에서 ::1로 풀려 연결되지 않을 수 있다.
      "/api": { target: "http://127.0.0.1:3000" },
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
