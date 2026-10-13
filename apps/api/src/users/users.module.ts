import { Module } from "@nestjs/common";
import { TokenModule } from "../auth/token.module.ts";
import { MeController } from "./me.controller.ts";
import { UsersRepository } from "./users.repository.ts";
import { UsersService } from "./users.service.ts";

@Module({
  imports: [TokenModule],
  controllers: [MeController],
  providers: [UsersRepository, UsersService],
  exports: [UsersRepository],
})
export class UsersModule {}
