import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.ts";
import { NonceStore } from "./nonce.store.ts";

@Module({
  controllers: [AuthController],
  providers: [NonceStore],
})
export class AuthModule {}
