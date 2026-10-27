import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.ts";
import { AuthController } from "./auth.controller.ts";
import { AuthService } from "./auth.service.ts";
import { NonceStore } from "./nonce.store.ts";
import { SiweVerifier } from "./siwe.verifier.ts";
import { TokenModule } from "./token/token.module.ts";

@Module({
  imports: [TokenModule, UsersModule],
  controllers: [AuthController],
  providers: [NonceStore, SiweVerifier, AuthService],
})
export class AuthModule {}
