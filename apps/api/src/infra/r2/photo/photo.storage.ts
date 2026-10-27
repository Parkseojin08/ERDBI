// 장비 사진 저장소(백엔드 API 설계 4절 장비 사진, 구현 계획 4.3 R2 저장 구조).
// 비공개 버킷에 키 equipment/<photo_id>로 둔다. 키에 확장자가 없고 형식은 Content-Type으로 저장해
// 조회 응답에 쓴다. 읽기·쓰기·삭제만 하고 업무 규칙(교체 순서, 권한)은 두지 않는다.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { Inject, Injectable } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../../../config/config.ts";
import { PhotoStorageError, photoKey } from "./photo.key.ts";

/** S3 호환 클라이언트 주입 토큰 */
export const R2_CLIENT = Symbol("R2_CLIENT");

/** 저장된 사진 */
export interface StoredPhoto {
  readonly bytes: Uint8Array;
  /** 업로드 때 저장한 Content-Type */
  readonly contentType: string;
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.name === "NoSuchKey" || error.$metadata.httpStatusCode === 404)
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

@Injectable()
export class PhotoStorage {
  private readonly client: Pick<S3Client, "send">;
  private readonly bucket: string;

  constructor(@Inject(R2_CLIENT) client: S3Client, @Inject(APP_CONFIG) config: AppConfig) {
    this.client = client;
    this.bucket = config.r2.bucket;
  }

  /** 사진을 저장한다. 같은 키가 있으면 덮어쓰지만, photo_id는 매번 새로 만들므로 겹치지 않는다. */
  async put(photoId: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const key = photoKey(photoId);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          ContentLength: bytes.byteLength,
        }),
      );
    } catch (error) {
      throw new PhotoStorageError(`사진 저장 실패(${key}): ${describe(error)}`, { cause: error });
    }
  }

  /** 사진을 읽는다. 객체가 없으면 null. */
  async get(photoId: string): Promise<StoredPhoto | null> {
    const key = photoKey(photoId);
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (output.Body === undefined || output.ContentType === undefined) {
        throw new Error("응답에 본문 또는 Content-Type이 없다");
      }
      return { bytes: await output.Body.transformToByteArray(), contentType: output.ContentType };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw new PhotoStorageError(`사진 읽기 실패(${key}): ${describe(error)}`, { cause: error });
    }
  }

  /** 사진을 지운다. 객체가 없어도 성공이다(S3 DeleteObject의 동작). */
  async delete(photoId: string): Promise<void> {
    const key = photoKey(photoId);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      throw new PhotoStorageError(`사진 삭제 실패(${key}): ${describe(error)}`, { cause: error });
    }
  }
}
