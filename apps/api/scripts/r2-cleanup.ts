// 고아 객체 정리 (개발자 실행, 구현 계획 4.3): npm run r2:cleanup [-- --older-than 24h] [--yes]
// R2의 equipment/ 목록과 equipment.photo_id를 비교해 참조 없는 객체를 고른다.
// 업로드 중인 객체를 남기도록 --older-than(예: 30m, 24h, 7d, 기본 24h)보다 오래된 것만 대상이다.
// equipment/ 밖의 키(r2-check/ 등)는 건드리지 않는다.
// 기본은 목록만 보여 주고, --yes를 붙여야 지운다. 지운 객체는 되돌릴 수 없다.
// 설정값은 루트 .env(DATABASE_URL)와 apps/api/.env(R2_*). 키 값은 출력하지 않는다.
import { DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { Pool } from "pg";
import { ConfigError, loadConfig, parseDuration } from "../src/config/config.ts";
import { type ListedObject, selectOrphans } from "../src/infra/r2/orphans.ts";
import { PHOTO_KEY_PREFIX } from "../src/infra/r2/photo/photo.key.ts";
import { createR2Client } from "../src/infra/r2/r2.client.ts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const olderThanIndex = args.indexOf("--older-than");
/** 고아 객체 경과 시간 기본값(2026-10-13 결정) */
const DEFAULT_OLDER_THAN = "24h";
const olderThan = olderThanIndex === -1 ? DEFAULT_OLDER_THAN : args[olderThanIndex + 1];
const confirmed = args.includes("--yes");
if (olderThan === undefined) {
  fail("사용법: npm run r2:cleanup [-- --older-than <기간: 30m, 24h, 7d>] [--yes]");
}

let config: ReturnType<typeof loadConfig>;
let minAgeMs: number;
try {
  config = loadConfig(process.env);
  minAgeMs = parseDuration("--older-than", olderThan);
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  fail(`설정값 오류 - ${error.message}`);
}

const client = createR2Client(config.r2);
const pool = new Pool({ connectionString: config.databaseUrl });
const bucket = config.r2.bucket;

async function listPhotoObjects(): Promise<ListedObject[]> {
  const objects: ListedObject[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: PHOTO_KEY_PREFIX,
        ContinuationToken: token,
      }),
    );
    for (const { Key, LastModified } of page.Contents ?? []) {
      if (Key !== undefined && LastModified !== undefined) {
        objects.push({ key: Key, lastModified: LastModified });
      }
    }
    token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
  } while (token !== undefined);
  return objects;
}

try {
  // 목록을 먼저 읽고 DB를 나중에 읽는다. 그 사이에 등록된 사진은 --older-than이 남긴다.
  const objects = await listPhotoObjects();
  const { rows } = await pool.query<{ photoId: string }>(
    `SELECT photo_id AS "photoId" FROM equipment WHERE photo_id IS NOT NULL`,
  );
  const orphans = selectOrphans(objects, {
    referencedPhotoIds: new Set(rows.map((row) => row.photoId)),
    now: new Date(),
    minAgeMs,
  });

  console.log(
    `버킷 ${bucket}: ${PHOTO_KEY_PREFIX} 객체 ${objects.length}개, DB 참조 ${rows.length}개, ` +
      `참조 없고 ${olderThan}보다 오래된 객체 ${orphans.length}개`,
  );
  for (const key of orphans) {
    console.log(`  ${key}`);
  }
  if (orphans.length === 0) {
    console.log("결과: 지울 객체 없음");
  } else if (!confirmed) {
    console.log("결과: 지우지 않음(목록만). 지우려면 --yes를 붙인다");
  } else {
    for (const key of orphans) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
    console.log(`결과: ${orphans.length}개 삭제`);
  }
} catch (error) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`결과: 실패 - ${message}`);
  process.exitCode = 1;
} finally {
  client.destroy();
  await pool.end();
}
