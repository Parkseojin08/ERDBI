// 단위 테스트용 앱. 실행 때와 같은 모듈·설정으로 띄운다.
import "reflect-metadata";
import type { Server } from "node:http";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { createAppModule } from "../app.module.ts";
import { configureApp } from "../app.setup.ts";
import type { AppConfig } from "../config/config.ts";

export const TEST_CONFIG: AppConfig = {
  rpcHttpUrl: "http://127.0.0.1:8545",
  chainId: 31337,
  contractAddress: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
  apiPort: 0,
  webOrigin: "http://localhost:5173",
  jwtAccessSecret: "test-access-secret-0123456789abcdef",
  jwtRefreshSecret: "test-refresh-secret-0123456789abcdef",
  accessTokenTtlMs: 15 * 60_000,
  refreshTokenTtlMs: 7 * 86_400_000,
  nonceTtlMs: 5 * 60_000,
};

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly server: Server;
  readonly config: AppConfig;
}

export async function createTestApp(overrides: Partial<AppConfig> = {}): Promise<TestApp> {
  const config = { ...TEST_CONFIG, ...overrides };
  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(config)],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return { app, server: app.getHttpServer(), config };
}
