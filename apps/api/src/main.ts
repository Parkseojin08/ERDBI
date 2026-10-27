import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createAppModule } from "./app/app.module.ts";
import { configureApp } from "./app/app.setup.ts";
import { ConfigError, loadConfig } from "./config/config.ts";
import { ChainService } from "./infra/chain/chain.service.ts";

/** 로컬 전용 서비스라 루프백에서만 받는다(Vite proxy가 이 주소로 전달한다). */
const LISTEN_HOST = "127.0.0.1";

async function bootstrap(): Promise<void> {
  const config = loadConfig(process.env);
  const app = await NestFactory.create<NestExpressApplication>(createAppModule(config));
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(config.apiPort, LISTEN_HOST);
  new Logger("Bootstrap").log(`API: http://${LISTEN_HOST}:${config.apiPort}/api`);
  await app.get(ChainService).logStatus();
}

try {
  await bootstrap();
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  console.error(`설정값 오류 - ${error.message} (루트 .env, apps/api/.env 확인)`);
  process.exitCode = 1;
}
