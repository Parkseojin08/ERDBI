// DB 테이블 목록 5절 확인 항목 실행기 (개발자 실행).
// db/checks/table-list-checks.sql을 실행한다. SQL 파일이 BEGIN으로 시작해 ROLLBACK으로 끝나므로
// 데이터를 남기지 않는다. 실패 항목이 있으면 SQL이 예외를 내고, 이 스크립트는 롤백 후 1로 끝난다.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";

const CHECK_FILE = join(import.meta.dirname, "..", "checks", "table-list-checks.sql");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL이 없다. 루트 .env에 넣거나 환경 변수로 지정한다.");
  process.exit(1);
}

const sql = await readFile(CHECK_FILE, "utf8");
const client = new Client({ connectionString: databaseUrl });
client.on("notice", (notice) => {
  console.log(notice.message);
});
await client.connect();

try {
  await client.query(sql);
  console.log("결과: 전체 통과 (변경 사항은 롤백함)");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  const message = error instanceof Error ? error.message : String(error);
  console.error(`결과: 실패 (롤백함) - ${message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
