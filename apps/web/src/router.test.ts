import { expect, test } from "vitest";
import viteConfig from "../vite.config.ts";

test("개발 서버는 localhost:5173 고정이고 /api를 경로 그대로 127.0.0.1:3000으로 전달한다", () => {
  const server = viteConfig.server;
  expect(server?.host).toBe("localhost");
  expect(server?.port).toBe(5173);
  expect(server?.strictPort).toBe(true);
  // rewrite·changeOrigin이 없어야 쿠키 Path(/api, /api/auth)와 Origin이 그대로 간다.
  expect(server?.proxy).toEqual({ "/api": { target: "http://127.0.0.1:3000" } });
});
