// 단위 테스트용 앱. 실행 때와 같은 모듈·설정으로 띄우고, 외부 연결(DB·노드·R2)만 대역으로 바꾼다.
import "reflect-metadata";
import type { Server } from "node:http";
import type { ModuleMetadata } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { createAppModule } from "../app/app.module.ts";
import { configureApp } from "../app/app.setup.ts";
import { BadgesRepository } from "../badges/badges.repository.ts";
import type { AppConfig } from "../config/config.ts";
import { EquipmentRepository } from "../equipment/equipment.repository.ts";
import { EquipmentCategoryRepository } from "../equipment-categories/equipment-category.repository.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import { PhotoStorage } from "../infra/r2/photo/photo.storage.ts";
import { RequestsRepository } from "../requests/requests.repository.ts";
import { UserSessionsRepository } from "../users/user-sessions.repository.ts";
import { UsersRepository } from "../users/users.repository.ts";
import {
  FakeChainService,
  FakePhotoStorage,
  InMemoryBadgesRepository,
  InMemoryEquipmentCategoryRepository,
  InMemoryEquipmentRepository,
  InMemoryRequestsRepository,
  InMemoryUserSessionsRepository,
  InMemoryUsersRepository,
} from "./fakes.ts";

export const TEST_CONFIG: AppConfig = {
  rpcHttpUrl: "http://127.0.0.1:8545",
  chainId: 31337,
  contractAddress: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
  apiPort: 0,
  webOrigin: "http://localhost:5173",
  jwtAccessSecret: "a1".repeat(32),
  jwtRefreshSecret: "b2".repeat(32),
  accessTokenTtlMs: 15 * 60_000,
  refreshTokenTtlMs: 7 * 86_400_000,
  refreshAbsoluteTtlMs: 30 * 86_400_000,
  nonceTtlMs: 5 * 60_000,
  r2: {
    accountId: "0".repeat(32),
    accessKeyId: "unused",
    secretAccessKey: "unused",
    bucket: "unused",
  },
  photoMaxBytes: 5 * 1024 * 1024,
};

export interface TestAppOptions {
  /** 설정값 중 바꿀 것 */
  readonly config?: Partial<AppConfig>;
  /** 시험용 컨트롤러를 담은 모듈 등 더 넣을 모듈 */
  readonly imports?: NonNullable<ModuleMetadata["imports"]>;
}

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly server: Server;
  readonly config: AppConfig;
  /** 사용자와 세션 행. 세션은 users.sessions(주소)로 본다 */
  readonly users: InMemoryUsersRepository;
  readonly chain: FakeChainService;
  readonly equipment: InMemoryEquipmentRepository;
  readonly categories: InMemoryEquipmentCategoryRepository;
  readonly requests: InMemoryRequestsRepository;
  readonly badges: InMemoryBadgesRepository;
  readonly photos: FakePhotoStorage;
}

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const config = { ...TEST_CONFIG, ...options.config };
  const users = new InMemoryUsersRepository();
  const sessions = new InMemoryUserSessionsRepository(users);
  const chain = new FakeChainService();
  const equipment = new InMemoryEquipmentRepository();
  const categories = new InMemoryEquipmentCategoryRepository(equipment);
  const requests = new InMemoryRequestsRepository();
  const badges = new InMemoryBadgesRepository();
  const photos = new FakePhotoStorage();
  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(config), ...(options.imports ?? [])],
  })
    .overrideProvider(UsersRepository)
    .useValue(users)
    .overrideProvider(UserSessionsRepository)
    .useValue(sessions)
    .overrideProvider(ChainService)
    .useValue(chain)
    .overrideProvider(EquipmentRepository)
    .useValue(equipment)
    .overrideProvider(EquipmentCategoryRepository)
    .useValue(categories)
    .overrideProvider(RequestsRepository)
    .useValue(requests)
    .overrideProvider(BadgesRepository)
    .useValue(badges)
    .overrideProvider(PhotoStorage)
    .useValue(photos)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return {
    app,
    server: app.getHttpServer(),
    config,
    users,
    chain,
    equipment,
    categories,
    requests,
    badges,
    photos,
  };
}
