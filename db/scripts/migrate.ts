// 마이그레이션 실행기 (개발자 실행).
// db/migrations의 NNNN_이름.sql을 번호 순으로 적용한다. 파일 하나를 트랜잭션 하나로 실행하고,
// 적용 기록은 schema_migrations 테이블 하나에 남긴다. 접속 정보는 DATABASE_URL.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "migrations");
const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL이 없다. 루트 .env에 넣거나 환경 변수로 지정한다.");
  process.exit(1);
}

const files = (await readdir(MIGRATIONS_DIR)).filter((name) => FILE_PATTERN.test(name)).toSorted();

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     VARCHAR(255) PRIMARY KEY CHECK (version ~ '^[0-9]{4}_[a-z0-9_]+\\.sql$'),
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await client.query<{ version: string }>(
    "SELECT version FROM schema_migrations ORDER BY version",
  );
  const applied = new Set(rows.map((row) => row.version));

  for (const version of applied) {
    if (!files.includes(version)) {
      console.warn(`경고: 적용 기록에는 있지만 파일이 없다: ${version}`);
    }
  }

  const pending = files.filter((name) => !applied.has(name));
  if (pending.length === 0) {
    console.log(`적용할 마이그레이션 없음 (적용됨 ${applied.size}개)`);
  }

  for (const version of pending) {
    const sql = await readFile(join(MIGRATIONS_DIR, version), "utf8");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
      await client.query("COMMIT");
      console.log(`적용: ${version}`);
    } catch (error) {
      await client.query("ROLLBACK");
      console.error(`실패: ${version} (롤백함)`);
      throw error;
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
