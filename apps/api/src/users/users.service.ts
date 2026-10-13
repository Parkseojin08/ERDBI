import type { LowercaseAddress } from "@erbdi/shared";
import { Injectable } from "@nestjs/common";
import { ChainService } from "../infra/chain/chain.service.ts";
import type { MeResponse } from "./dto/me.response.ts";
import { type User, UsersRepository } from "./users.repository.ts";

function toMe(address: LowercaseAddress, user: User | null, isAdmin: boolean): MeResponse {
  return {
    address,
    registered: user !== null,
    isAdmin,
    user:
      user === null
        ? null
        : { id: user.id, name: user.name, department: user.department, contact: user.contact },
  };
}

@Injectable()
export class UsersService {
  private readonly users: UsersRepository;
  private readonly chain: ChainService;

  constructor(users: UsersRepository, chain: ChainService) {
    this.users = users;
    this.chain = chain;
  }

  /** 내 정보: 가입 정보는 DB, 관리자 여부는 컨트랙트에서 읽는다(DB에 역할을 두지 않는다). */
  async getMe(address: LowercaseAddress): Promise<MeResponse> {
    const [user, isAdmin] = await Promise.all([
      this.users.findByWalletAddress(address),
      this.chain.isAdmin(address),
    ]);
    return toMe(address, user, isAdmin);
  }
}
