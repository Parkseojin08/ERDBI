// apps/api/openapi.json을 다시 만든다(개발자 실행: npm run openapi -w @erbdi/api).
// 앱을 띄우되 듣지 않는다. DB·노드·R2에는 연결하지 않으므로 설정값은 자리만 채운다.
import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createAppModule } from "./app.module.ts";
import { configureApp } from "./app.setup.ts";
import { loadConfig } from "./config/config.ts";
import { buildOpenApiDocument } from "./openapi.ts";

const OUTPUT = join(import.meta.dirname, "..", "openapi.json");

const config = loadConfig({
  CONTRACT_ADDRESS: `0x${"0".repeat(40)}`,
  DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
  JWT_ACCESS_SECRET: "openapi-generate-access-placeholder!",
  JWT_REFRESH_SECRET: "openapi-generate-refresh-placeholder",
  R2_ACCOUNT_ID: "0".repeat(32),
  R2_ACCESS_KEY_ID: "unused",
  R2_SECRET_ACCESS_KEY: "unused",
  R2_BUCKET: "unused",
});
const app = await NestFactory.create<NestExpressApplication>(createAppModule(config), {
  logger: false,
});
configureApp(app);
await app.init();
writeFileSync(OUTPUT, `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
await app.close();
console.log(`작성: ${OUTPUT}`);
