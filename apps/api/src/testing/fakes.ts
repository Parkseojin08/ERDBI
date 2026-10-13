// 단위 테스트용 대역: DB(users 테이블)와 노드(관리자 확인 조회)를 메모리로 바꾼다.
// 실제 SQL과 컨트랙트 조회는 통합 테스트(test/)가 확인한다.
import { randomUUID } from "node:crypto";
import type { LowercaseAddress } from "@erbdi/shared";
import { ProblemException } from "../common/problem.ts";
import type { ChainService } from "../infra/chain/chain.service.ts";
import type {
  NewUser,
  StoredRefreshToken,
  User,
  UsersRepository,
} from "../users/users.repository.ts";

interface StoredUser extends User {
  refresh: StoredRefreshToken | null;
}

/** UsersRepository와 같은 동작(회전 조건 포함)을 메모리에서 흉내 낸다. */
export class InMemoryUsersRepository implements Pick<UsersRepository, keyof UsersRepository> {
  private readonly users = new Map<LowercaseAddress, StoredUser>();

  findByWalletAddress(walletAddress: LowercaseAddress): Promise<User | null> {
    const user = this.users.get(walletAddress);
    return Promise.resolve(user === undefined ? null : toUser(user));
  }

  create(user: NewUser, refresh: StoredRefreshToken): Promise<User | null> {
    if (this.users.has(user.walletAddress)) {
      return Promise.resolve(null);
    }
    const stored = { id: randomUUID(), ...user, refresh };
    this.users.set(user.walletAddress, stored);
    return Promise.resolve(toUser(stored));
  }

  setRefreshToken(walletAddress: LowercaseAddress, refresh: StoredRefreshToken): Promise<boolean> {
    const user = this.users.get(walletAddress);
    if (user === undefined) {
      return Promise.resolve(false);
    }
    user.refresh = refresh;
    return Promise.resolve(true);
  }

  rotateRefreshToken(
    walletAddress: LowercaseAddress,
    currentHash: string,
    next: StoredRefreshToken,
  ): Promise<boolean> {
    const user = this.users.get(walletAddress);
    if (user?.refresh?.hash !== currentHash || user.refresh.expiresAt.getTime() <= Date.now()) {
      return Promise.resolve(false);
    }
    user.refresh = next;
    return Promise.resolve(true);
  }

  clearRefreshToken(walletAddress: LowercaseAddress): Promise<void> {
    const user = this.users.get(walletAddress);
    if (user !== undefined) {
      user.refresh = null;
    }
    return Promise.resolve();
  }

  /** 시험용: 저장된 refresh token(해시·만료) */
  storedRefresh(walletAddress: LowercaseAddress): StoredRefreshToken | null | undefined {
    return this.users.get(walletAddress)?.refresh;
  }

  /** 시험용: 가입한 사용자 수 */
  get count(): number {
    return this.users.size;
  }
}

function toUser({ refresh: _refresh, ...user }: StoredUser): User {
  return user;
}

/** ChainService 대역: 관리자 목록을 메모리에 둔다. */
export class FakeChainService implements Pick<ChainService, "isAdmin"> {
  readonly admins = new Set<LowercaseAddress>();
  /** true면 노드에 연결하지 못한 것처럼 동작한다 */
  unavailable = false;
  /** isAdmin 호출 횟수(요청마다 조회하는지 확인) */
  calls = 0;

  isAdmin(account: LowercaseAddress): Promise<boolean> {
    this.calls += 1;
    if (this.unavailable) {
      return Promise.reject(new ProblemException("chain-unavailable"));
    }
    return Promise.resolve(this.admins.has(account));
  }
}
