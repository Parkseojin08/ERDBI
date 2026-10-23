// 개발용 초기화 (개발자 실행). 마이그레이션이 만든 테이블·타입과 적용 기록을 지운다.
// 데이터가 모두 사라지므로 --yes가 있어야 실행한다: npm run db:reset -- --yes
import { Client } from "pg";

if (!process.argv.includes("--yes")) {
  console.error("모든 테이블과 데이터를 지운다. 실행하려면: npm run db:reset -- --yes");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL이 없다. 루트 .env에 넣거나 환경 변수로 지정한다.");
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  await client.query("BEGIN");
  await client.query(`
    DROP TABLE IF EXISTS request, equipment, equipment_category, user_session, users, badge_event, badge, sync_state, schema_migrations;
    DROP TYPE IF EXISTS badge_status, badge_event_type;
  `);
  await client.query("COMMIT");
  console.log("초기화 완료: 테이블·타입·적용 기록 삭제");
} catch (error) {
  await client.query("ROLLBACK");
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
