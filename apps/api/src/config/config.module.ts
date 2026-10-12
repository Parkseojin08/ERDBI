import { type DynamicModule, Module } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "./config.ts";

@Module({})
export class ConfigModule {}

/** 설정값을 전역으로 제공한다. `@Inject(APP_CONFIG)`로 받는다. */
export function createConfigModule(config: AppConfig): DynamicModule {
  return {
    module: ConfigModule,
    global: true,
    providers: [{ provide: APP_CONFIG, useValue: config }],
    exports: [APP_CONFIG],
  };
}
