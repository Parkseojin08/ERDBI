import { S3Client } from "@aws-sdk/client-s3";
import type { R2Config } from "../../config/config.ts";

/**
 * R2는 S3 호환 API로 쓴다(엔드포인트 https://<계정 ID>.r2.cloudflarestorage.com, region auto).
 * 만들 때는 연결하지 않는다. API와 개발자 실행 스크립트(r2:cleanup)가 함께 쓴다.
 */
export function createR2Client(config: R2Config): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
}
