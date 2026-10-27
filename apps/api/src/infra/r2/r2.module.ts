import type { S3Client } from "@aws-sdk/client-s3";
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../../config/config.ts";
import { PhotoStorage, R2_CLIENT } from "./photo/photo.storage.ts";
import { createR2Client } from "./r2.client.ts";

/** 앱이 내려갈 때 연결을 닫는다. */
@Injectable()
class R2Lifecycle implements OnApplicationShutdown {
  private readonly client: S3Client;

  constructor(@Inject(R2_CLIENT) client: S3Client) {
    this.client = client;
  }

  onApplicationShutdown(): void {
    this.client.destroy();
  }
}

/** Cloudflare R2 연결과 장비 사진 저장소. 연결은 첫 요청 때 맺는다. */
@Global()
@Module({
  providers: [
    {
      provide: R2_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): S3Client => createR2Client(config.r2),
    },
    R2Lifecycle,
    PhotoStorage,
  ],
  exports: [PhotoStorage],
})
export class R2Module {}
