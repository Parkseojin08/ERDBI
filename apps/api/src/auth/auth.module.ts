import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.ts";
import { NonceStore } from "./nonce.store.ts";
import { TokenService } from "./token.service.ts";

@Module({
  controllers: [AuthController],
  providers: [NonceStore, TokenService],
  exports: [TokenService],
})
export class AuthModule {}
