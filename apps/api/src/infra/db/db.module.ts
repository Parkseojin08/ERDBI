import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Pool } from "pg";
import { APP_CONFIG, type AppConfig } from "../../config/config.ts";

/** pg Pool 주입 토큰. SQL은 각 기능 모듈의 repository가 직접 쓴다(ORM 없음). */
export const PG_POOL = Symbol("PG_POOL");

/** 앱이 내려갈 때 연결을 닫는다. */
@Injectable()
class PoolLifecycle implements OnApplicationShutdown {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/** PostgreSQL 연결. 연결은 첫 쿼리 때 맺는다. */
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): Pool => {
        const pool = new Pool({ connectionString: config.databaseUrl });
        const logger = new Logger("Database");
        // 쉬는 연결이 끊겨도 프로세스가 죽지 않게 한다. 다음 쿼리가 새 연결을 맺는다.
        pool.on("error", (error) => logger.error(`쉬는 연결 오류: ${error.message}`));
        return pool;
      },
    },
    PoolLifecycle,
  ],
  exports: [PG_POOL],
})
export class DbModule {}
