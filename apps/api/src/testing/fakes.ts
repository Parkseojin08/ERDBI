// 단위 테스트용 대역: DB(users·equipment·request 테이블), 노드(관리자 확인 조회), R2를 메모리로 바꾼다.
// 실제 SQL과 컨트랙트 조회는 통합 테스트(test/)가 확인한다.
import { randomUUID } from "node:crypto";
import type { LowercaseAddress } from "@erbdi/shared";
import type { PageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem.ts";
import type {
  Equipment,
  EquipmentChanges,
  EquipmentListItem,
  EquipmentRepository,
  EquipmentSearch,
  NewEquipment,
  UpdatedEquipment,
} from "../equipment/equipment.repository.ts";
import type { ChainService } from "../infra/chain/chain.service.ts";
import { PhotoStorageError } from "../infra/r2/photo.key.ts";
import type { PhotoStorage, StoredPhoto } from "../infra/r2/photo.storage.ts";
import type {
  BadgeStatusCode,
  NewRentalRequest,
  RentalRequest,
  RentalRequestSearch,
  RequestsRepository,
} from "../requests/requests.repository.ts";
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

function slice<T>(rows: readonly T[], { limit, offset }: PageWindow): T[] {
  return rows.slice(offset, offset + limit);
}

/** EquipmentRepository 대역. 식별자는 1부터 늘어난다. */
export class InMemoryEquipmentRepository
  implements Pick<EquipmentRepository, keyof EquipmentRepository>
{
  private readonly rows = new Map<string, Equipment>();
  /** 시험용: 유효 배지가 있는(대여 불가) 장비 식별자 */
  readonly unavailable = new Set<string>();
  /** 시험용: true면 쓰기(create·update)가 실패한다 */
  failWrites = false;

  create(equipment: NewEquipment): Promise<Equipment> {
    if (this.failWrites) {
      return Promise.reject(new Error("DB 쓰기 실패(시험)"));
    }
    const created = { id: String(this.rows.size + 1), ...equipment };
    this.rows.set(created.id, created);
    return Promise.resolve(created);
  }

  findById(id: string): Promise<Equipment | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  update(id: string, changes: EquipmentChanges): Promise<UpdatedEquipment | null> {
    if (this.failWrites) {
      return Promise.reject(new Error("DB 쓰기 실패(시험)"));
    }
    const current = this.rows.get(id);
    if (current === undefined) {
      return Promise.resolve(null);
    }
    const equipment = {
      id,
      name: changes.name ?? current.name,
      photoId: changes.photoId ?? current.photoId,
    };
    this.rows.set(id, equipment);
    return Promise.resolve({ equipment, previousPhotoId: current.photoId });
  }

  search(search: EquipmentSearch): Promise<{ items: EquipmentListItem[]; total: number }> {
    const keyword = search.q?.toLowerCase();
    const matched = [...this.rows.values()]
      .filter((row) => keyword === undefined || row.name.toLowerCase().includes(keyword))
      .toReversed()
      .map((row) => ({ ...row, available: !this.unavailable.has(row.id) }));
    return Promise.resolve({ items: slice(matched, search), total: matched.length });
  }
}

/** RequestsRepository 대역. 장비·사용자 정보는 시험이 넣어 둔 값에서 읽는다. */
export class InMemoryRequestsRepository
  implements Pick<RequestsRepository, keyof RequestsRepository>
{
  private readonly rows: RentalRequest[] = [];
  /** 시험용: 있는 장비(식별자 → 장비명) */
  readonly equipment = new Map<string, string>();
  /** 시험용: 가입한 사용자(식별자 → 신청자 정보) */
  readonly users = new Map<string, RentalRequest["requester"]>();
  /** 시험용: 배지 사본의 상태(신청 식별자 → 상태) */
  readonly badges = new Map<string, BadgeStatusCode>();
  /** 시험용: 유효 배지가 있는(대여 불가) 장비 식별자 */
  readonly unavailableEquipment = new Set<string>();

  isEquipmentAvailable(equipmentId: string): Promise<boolean | null> {
    if (!this.equipment.has(equipmentId)) {
      return Promise.resolve(null);
    }
    return Promise.resolve(!this.unavailableEquipment.has(equipmentId));
  }

  create(request: NewRentalRequest): Promise<string | null> {
    const equipmentName = this.equipment.get(request.equipmentId);
    const requester = this.users.get(request.userId);
    if (equipmentName === undefined || requester === undefined) {
      return Promise.resolve(null);
    }
    const id = String(this.rows.length + 1);
    this.rows.push({
      id,
      equipmentId: request.equipmentId,
      equipmentName,
      reason: request.reason,
      requester,
      badgeStatus: null,
    });
    return Promise.resolve(id);
  }

  findById(id: string): Promise<RentalRequest | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    return Promise.resolve(row === undefined ? null : this.withBadge(row));
  }

  search(search: RentalRequestSearch): Promise<{ items: RentalRequest[]; total: number }> {
    const matched = this.rows
      .map((row) => this.withBadge(row))
      .filter(
        (row) =>
          (search.userId === undefined || row.requester.id === search.userId) &&
          (search.badgeStatus === undefined || row.badgeStatus === search.badgeStatus),
      )
      .toReversed();
    return Promise.resolve({ items: slice(matched, search), total: matched.length });
  }

  private withBadge(row: RentalRequest): RentalRequest {
    return { ...row, badgeStatus: this.badges.get(row.id) ?? null };
  }
}

/** PhotoStorage 대역. 객체를 메모리에 두고 호출 순서를 기록한다. */
export class FakePhotoStorage implements Pick<PhotoStorage, keyof PhotoStorage> {
  readonly objects = new Map<string, StoredPhoto>();
  /** 호출 기록(예: "put <photo_id>") */
  readonly calls: string[] = [];
  failPut = false;
  failGet = false;
  failDelete = false;

  put(photoId: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.calls.push(`put ${photoId}`);
    if (this.failPut) {
      return Promise.reject(new PhotoStorageError("사진 저장 실패(시험)"));
    }
    this.objects.set(photoId, { bytes, contentType });
    return Promise.resolve();
  }

  get(photoId: string): Promise<StoredPhoto | null> {
    this.calls.push(`get ${photoId}`);
    if (this.failGet) {
      return Promise.reject(new PhotoStorageError("사진 읽기 실패(시험)"));
    }
    return Promise.resolve(this.objects.get(photoId) ?? null);
  }

  delete(photoId: string): Promise<void> {
    this.calls.push(`delete ${photoId}`);
    if (this.failDelete) {
      return Promise.reject(new PhotoStorageError("사진 삭제 실패(시험)"));
    }
    this.objects.delete(photoId);
    return Promise.resolve();
  }
}
