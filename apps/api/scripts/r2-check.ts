// R2 시험 스크립트 (개발자 실행, 1단계 완료 조건 4).
// 비공개 버킷에 무작위 키로 시험 객체를 쓰고(Put) 읽어(Get) 내용과 Content-Type을 비교한 뒤 지우고(Delete),
// 지워졌는지(Head 404) 확인한다. 설정값은 apps/api/.env의 R2_ACCOUNT_ID·R2_ACCESS_KEY_ID·
// R2_SECRET_ACCESS_KEY·R2_BUCKET. 키 값은 출력하지 않는다.
// 개발용 버킷을 함께 쓰므로 시험 객체는 r2-check/<UUID>에 두고, 자기가 쓴 객체만 지운다.
import { randomBytes, randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";

const {
  R2_ACCOUNT_ID: accountId,
  R2_ACCESS_KEY_ID: accessKeyId,
  R2_SECRET_ACCESS_KEY: secretAccessKey,
  R2_BUCKET: bucket,
} = process.env;
if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
  console.error(
    "설정값 없음: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (apps/api/.env)",
  );
  process.exit(1);
}
// 형식이 틀리면 네트워크 요청 전에 멈춘다. 값은 출력하지 않는다.
if (!/^[0-9a-f]{32}$/i.test(accountId)) {
  console.error("R2_ACCOUNT_ID는 계정 ID 32자리만 넣는다(URL 아님)");
  process.exit(1);
}

const client = new S3Client({
  region: "auto",
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId, secretAccessKey },
});

const key = `r2-check/${randomUUID()}`;
const body = randomBytes(32).toString("hex");
let written = false;

async function isGone(): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return false;
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
      return true;
    }
    throw error;
  }
}

try {
  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: "text/plain" }),
  );
  written = true;
  console.log(`쓰기 성공: ${bucket}/${key}`);

  const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const text = await got.Body?.transformToString();
  if (text !== body) {
    throw new Error("읽은 내용이 쓴 내용과 다르다");
  }
  // 사진 형식은 업로드 때의 Content-Type으로 저장하고 조회 응답에 쓴다(구현 계획 4.3).
  if (got.ContentType !== "text/plain") {
    throw new Error(`읽은 Content-Type이 쓴 값과 다르다: ${got.ContentType}`);
  }
  console.log("읽기 성공: 내용·Content-Type 일치");

  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  written = false;
  if (!(await isGone())) {
    throw new Error("삭제 후에도 객체가 남아 있다");
  }
  console.log("삭제 성공: 객체 없음(404) 확인");
  console.log("결과: R2 쓰기·읽기·삭제 통과");
} catch (error) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`결과: 실패 - ${message}`);
  process.exitCode = 1;
} finally {
  if (written) {
    await client
      .send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      .then(() => console.error(`정리: 시험 객체 삭제함 (${key})`))
      .catch(() => console.error(`정리 실패: 시험 객체가 남았을 수 있다 (${key})`));
  }
}
