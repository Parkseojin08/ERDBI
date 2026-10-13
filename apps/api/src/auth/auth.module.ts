import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { AuthController } from "./auth.controller.ts";
import { AuthService } from "./auth.service.ts";
import { NonceStore } from "./nonce.store.ts";
import { SiweVerifier } from "./siwe.verifier.ts";
import { TokenService } from "./token.service.ts";

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [NonceStore, SiweVerifier, TokenService, AuthService],
  exports: [TokenService],
})
export class AuthModule {}
