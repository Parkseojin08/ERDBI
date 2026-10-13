import { Global, Module } from "@nestjs/common";
import { ChainService } from "./chain.service.ts";

@Global()
@Module({
  providers: [ChainService],
  exports: [ChainService],
})
export class ChainModule {}
