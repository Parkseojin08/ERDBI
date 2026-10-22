// 단위 테스트용 대역: DB(users·equipment·request 테이블), 노드(관리자 확인 조회), R2를 메모리로 바꾼다.
// 실제 SQL과 컨트랙트 조회는 통합 테스트(test/)가 확인한다.
import { randomUUID } from "node:crypto";
import type {
  BadgeEventRow,
  BadgeRow,
  LowercaseAddress,
  LowercaseHash,
  BadgeStatusCode as SharedBadgeStatusCode,
  SyncStateRow,
} from "@erbdi/shared";
import type {
  BadgeEventSearch,
  BadgesRepository,
  EquipmentStats,
  RequestStatusCounts,
} from "../badges/badges.repository.ts";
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
import type {
  EquipmentCategory,
  EquipmentCategoryRepository,
} from "../equipment-categories/equipment-category.repository.ts";
import type { BadgeLogEntry, ChainService } from "../infra/chain/chain.service.ts";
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
  UserProfileValues,
  UserSummary,
  UsersRepository,
} from "../users/users.repository.ts";

interface StoredUser extends Omit<User, "isUser"> {
  isUser: boolean;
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
    const stored = { id: randomUUID(), ...user, isUser: true, refresh };
    this.users.set(user.walletAddress, stored);
    return Promise.resolve(toUser(stored));
  }

  /** 로그인: 새 refresh를 저장하고, 탈퇴 계정이면 복구한다(is_user = TRUE). */
  setRefreshToken(walletAddress: LowercaseAddress, refresh: StoredRefreshToken): Promise<boolean> {
    const user = this.users.get(walletAddress);
    if (user === undefined) {
      return Promise.resolve(false);
    }
    user.refresh = refresh;
    user.isUser = true;
    return Promise.resolve(true);
  }

  updateProfile(walletAddress: LowercaseAddress, profile: UserProfileValues): Promise<User | null> {
    const user = this.users.get(walletAddress);
    if (user === undefined) {
      return Promise.resolve(null);
    }
    Object.assign(user, profile);
    return Promise.resolve(toUser(user));
  }

  /** 탈퇴: 사용 중이던 계정만 비활성화하고 refresh를 비운다. */
  withdraw(walletAddress: LowercaseAddress): Promise<boolean> {
    const user = this.users.get(walletAddress);
    if (user === undefined || !user.isUser) {
      return Promise.resolve(false);
    }
    user.isUser = false;
    user.refresh = null;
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

  /** 가입 사용자 목록: 탈퇴 제외, 이름·id 오름차순, 페이지 자르기 */
  listRegistered(window: PageWindow): Promise<{ items: UserSummary[]; total: number }> {
    const all = [...this.users.values()]
      .filter((user) => user.isUser)
      .toSorted((a, b) => (a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1))
      .map(({ id, name, department }) => ({ id, name, department }));
    return Promise.resolve({
      items: all.slice(window.offset, window.offset + window.limit),
      total: all.length,
    });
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

/**
 * EquipmentCategoryRepository 대역. 분류 이름은 장비 대역이 읽도록 같은 표에 둔다.
 * 사용 중 삭제 거부(외래 키)는 장비 대역에 분류가 남아 있는지로 흉내 낸다.
 */
export class InMemoryEquipmentCategoryRepository
  implements Pick<EquipmentCategoryRepository, keyof EquipmentCategoryRepository>
{
  private readonly rows = new Map<string, EquipmentCategory>();
  private nextId = 1;
  private readonly equipment: InMemoryEquipmentRepository;

  constructor(equipment: InMemoryEquipmentRepository) {
    this.equipment = equipment;
  }

  list(): Promise<EquipmentCategory[]> {
    return Promise.resolve([...this.rows.values()]);
  }

  findById(id: string): Promise<EquipmentCategory | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  create(name: string): Promise<CategoryWrite> {
    if ([...this.rows.values()].some((row) => row.name === name)) {
      return Promise.resolve({ kind: "name-taken" });
    }
    const category = { id: String(this.nextId), name };
    this.nextId += 1;
    this.rows.set(category.id, category);
    this.equipment.categoryNames.set(category.id, name);
    return Promise.resolve({ kind: "ok", category });
  }

  update(id: string, name: string): Promise<CategoryWrite> {
    const current = this.rows.get(id);
    if (current === undefined) {
      return Promise.resolve({ kind: "not-found" });
    }
    if ([...this.rows.values()].some((row) => row.id !== id && row.name === name)) {
      return Promise.resolve({ kind: "name-taken" });
    }
    const category = { id, name };
    this.rows.set(id, category);
    this.equipment.categoryNames.set(id, name);
    return Promise.resolve({ kind: "ok", category });
  }

  delete(id: string): Promise<{ kind: "ok" } | { kind: "not-found" } | { kind: "in-use" }> {
    if (!this.rows.has(id)) {
      return Promise.resolve({ kind: "not-found" });
    }
    if (this.equipment.hasCategory(id)) {
      return Promise.resolve({ kind: "in-use" });
    }
    this.rows.delete(id);
    this.equipment.categoryNames.delete(id);
    return Promise.resolve({ kind: "ok" });
  }
}

type CategoryWrite =
  | { readonly kind: "ok"; readonly category: EquipmentCategory }
  | { readonly kind: "not-found" }
  | { readonly kind: "name-taken" };

/** 장비 대역의 행 */
interface EquipmentRow {
  readonly id: string;
  readonly name: string;
  readonly photoId: string | null;
  readonly categoryId: string | null;
  readonly suspended: boolean;
}

/** ChainService 대역: 관리자·배지·트랜잭션·블록을 메모리에 둔다. */
export class FakeChainService implements Pick<ChainService, keyof ChainService> {
  readonly admins = new Set<LowercaseAddress>();
  /** true면 노드에 연결하지 못한 것처럼 동작한다 */
  unavailable = false;
  /** isAdmin 호출 횟수(요청마다 조회하는지 확인) */
  calls = 0;
  /** 배지 식별자 → 컨트랙트 값 */
  readonly badges = new Map<
    string,
    { requestId: string; equipmentId: string; renter: LowercaseAddress; status: number }
  >();
  /** 트랜잭션 해시 → 노드 보관 여부 */
  readonly transactions = new Map<LowercaseHash, { mined: boolean }>();
  /** 트랜잭션 해시 → 영수증(성공·실패)과 그 영수증의 배지 로그 */
  readonly receipts = new Map<
    LowercaseHash,
    { status: "success" | "reverted"; logs: BadgeLogEntry[] }
  >();
  /** 최신 블록 번호 */
  latestBlock = 0n;
  /** 블록 번호 → 블록 해시 */
  readonly blockHashes = new Map<string, LowercaseHash>();
  /** badgeLogs가 돌려줄 로그 */
  presetLogs: BadgeLogEntry[] = [];

  isAdmin(account: LowercaseAddress): Promise<boolean> {
    this.calls += 1;
    if (this.unavailable) {
      return Promise.reject(new ProblemException("chain-unavailable"));
    }
    return Promise.resolve(this.admins.has(account));
  }

  private guard(): void {
    if (this.unavailable) {
      throw new ProblemException("chain-unavailable");
    }
  }

  badgeIdByRequest(requestId: bigint): Promise<bigint> {
    this.guard();
    for (const [id, badge] of this.badges) {
      if (badge.requestId === requestId.toString()) {
        return Promise.resolve(BigInt(id));
      }
    }
    return Promise.resolve(0n);
  }

  activeBadgeIdByEquipment(equipmentId: bigint): Promise<bigint> {
    this.guard();
    for (const [id, badge] of this.badges) {
      if (
        badge.equipmentId === equipmentId.toString() &&
        (badge.status === 1 || badge.status === 2)
      ) {
        return Promise.resolve(BigInt(id));
      }
    }
    return Promise.resolve(0n);
  }

  badgeOf(badgeId: bigint): Promise<{
    requestId: string;
    equipmentId: string;
    renter: LowercaseAddress;
    status: number;
  } | null> {
    this.guard();
    return Promise.resolve(this.badges.get(badgeId.toString()) ?? null);
  }

  transactionOf(hash: LowercaseHash): Promise<{ blockNumber: bigint | null } | null> {
    this.guard();
    const found = this.transactions.get(hash);
    if (found === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({ blockNumber: found.mined ? this.latestBlock : null });
  }

  receiptOf(
    hash: LowercaseHash,
  ): Promise<{ status: "success" | "reverted"; logs: readonly BadgeLogEntry[] } | null> {
    this.guard();
    const found = this.receipts.get(hash);
    if (found === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({ status: found.status, logs: found.logs });
  }

  blockNumber(): Promise<bigint> {
    this.guard();
    return Promise.resolve(this.latestBlock);
  }

  blockHashOf(blockNumber: bigint): Promise<LowercaseHash | null> {
    this.guard();
    return Promise.resolve(this.blockHashes.get(blockNumber.toString()) ?? null);
  }

  badgeLogs(_fromBlock: bigint, _toBlock: bigint): Promise<readonly BadgeLogEntry[]> {
    this.guard();
    return Promise.resolve(this.presetLogs);
  }

  logStatus(): Promise<void> {
    return Promise.resolve();
  }
}

function slice<T>(rows: readonly T[], { limit, offset }: PageWindow): T[] {
  return rows.slice(offset, offset + limit);
}

/** EquipmentRepository 대역. 식별자는 1부터 늘어난다. */
export class InMemoryEquipmentRepository
  implements Pick<EquipmentRepository, keyof EquipmentRepository>
{
  private readonly rows = new Map<string, EquipmentRow>();
  /** 시험용: 유효 배지가 있는(대여 불가) 장비 식별자 */
  readonly unavailable = new Set<string>();
  /** 시험용: true면 쓰기(create·update)가 실패한다 */
  failWrites = false;
  /** 분류 식별자 → 분류 이름. 분류 대역과 같이 쓴다 */
  readonly categoryNames = new Map<string, string>();

  /** 시험용: 이 분류를 쓰는 장비가 있는지(분류 삭제 거부 흉내) */
  hasCategory(categoryId: string): boolean {
    return [...this.rows.values()].some((row) => row.categoryId === categoryId);
  }

  create(equipment: NewEquipment): Promise<Equipment> {
    if (this.failWrites) {
      return Promise.reject(new Error("DB 쓰기 실패(시험)"));
    }
    const created: EquipmentRow = {
      id: String(this.rows.size + 1),
      name: equipment.name,
      photoId: equipment.photoId,
      categoryId: equipment.categoryId ?? null,
      suspended: false,
    };
    this.rows.set(created.id, created);
    return Promise.resolve(this.view(created));
  }

  findById(id: string): Promise<Equipment | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? null : this.view(row));
  }

  private view(row: EquipmentRow): Equipment {
    const categoryName =
      row.categoryId === null ? null : (this.categoryNames.get(row.categoryId) ?? null);
    return {
      id: row.id,
      name: row.name,
      photoId: row.photoId,
      categoryId: row.categoryId,
      categoryName,
      suspended: row.suspended,
    };
  }

  update(id: string, changes: EquipmentChanges): Promise<UpdatedEquipment | null> {
    if (this.failWrites) {
      return Promise.reject(new Error("DB 쓰기 실패(시험)"));
    }
    const current = this.rows.get(id);
    if (current === undefined) {
      return Promise.resolve(null);
    }
    const row = {
      id,
      name: changes.name ?? current.name,
      photoId: changes.photoId ?? current.photoId,
      categoryId: changes.categoryId === undefined ? current.categoryId : changes.categoryId,
      suspended: current.suspended,
    };
    this.rows.set(id, row);
    return Promise.resolve({ equipment: this.view(row), previousPhotoId: current.photoId });
  }

  setSuspended(id: string, suspended: boolean): Promise<Equipment | null> {
    if (this.failWrites) {
      return Promise.reject(new Error("DB 쓰기 실패(시험)"));
    }
    const current = this.rows.get(id);
    if (current === undefined) {
      return Promise.resolve(null);
    }
    const row = { ...current, suspended };
    this.rows.set(id, row);
    return Promise.resolve(this.view(row));
  }

  search(search: EquipmentSearch): Promise<{ items: EquipmentListItem[]; total: number }> {
    const keyword = search.q?.toLowerCase();
    const matched = [...this.rows.values()]
      .filter((row) => keyword === undefined || row.name.toLowerCase().includes(keyword))
      .toReversed()
      .map((row) => ({
        ...this.view(row),
        available: !row.suspended && !this.unavailable.has(row.id),
      }));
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
  /** 시험용: 사용 중지된 장비 식별자 */
  readonly suspendedEquipment = new Set<string>();

  isEquipmentSuspended(equipmentId: string): Promise<boolean | null> {
    if (!this.equipment.has(equipmentId)) {
      return Promise.resolve(null);
    }
    return Promise.resolve(this.suspendedEquipment.has(equipmentId));
  }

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

/** BadgesRepository 대역. badge·badge_event·sync_state를 메모리로 읽는다. */
export class InMemoryBadgesRepository implements Pick<BadgesRepository, keyof BadgesRepository> {
  readonly badges = new Map<string, BadgeRow>();
  readonly events: BadgeEventRow[] = [];
  syncState: SyncStateRow | null = null;
  /** 시험용: 장비(식별자 → 장비명). 통계 집계에 쓴다 */
  readonly equipment = new Map<string, string>();
  /** 시험용: 신청(식별자). 통계 집계에 쓴다 */
  readonly requestIds = new Set<string>();

  findBadgeById(id: string): Promise<BadgeRow | null> {
    return Promise.resolve(this.badges.get(id) ?? null);
  }

  findBadgeByRequestId(requestId: string): Promise<BadgeRow | null> {
    const matched = [...this.badges.values()]
      .filter((row) => row.requestId === requestId)
      .toSorted((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
    return Promise.resolve(matched[0] ?? null);
  }

  findEffectiveBadgeByEquipment(equipmentId: string): Promise<BadgeRow | null> {
    const matched = [...this.badges.values()]
      .filter(
        (row) =>
          row.equipmentId === equipmentId && (row.status === "ISSUED" || row.status === "RENTED"),
      )
      .toSorted((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
    return Promise.resolve(matched[0] ?? null);
  }

  findEventsByBadgeId(badgeId: string): Promise<BadgeEventRow[]> {
    return Promise.resolve(
      this.events
        .filter((event) => event.badgeId === badgeId)
        .toSorted((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex),
    );
  }

  findEventsPage(search: BadgeEventSearch): Promise<{ items: BadgeEventRow[]; total: number }> {
    const matched = this.events
      .filter((event) => {
        const badge = this.badges.get(event.badgeId);
        if (badge === undefined) {
          return false;
        }
        // 배지 행의 장비와 대여자로 거른다(이벤트에 장비 식별자가 없다).
        const badgeEquipment = this.badgeEquipmentOf(event.badgeId);
        return (
          badgeEquipment === search.equipmentId &&
          (search.borrowerAddress === undefined || badge.borrowerAddress === search.borrowerAddress)
        );
      })
      .toSorted((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
    const { limit, offset } = search;
    return Promise.resolve({
      items: matched.slice(offset, offset + limit),
      total: matched.length,
    });
  }

  /** 시험용: 이벤트의 배지가 속한 장비. 배지 행에서 읽는다 */
  private badgeEquipmentOf(badgeId: string): string | undefined {
    return this.badges.get(badgeId)?.equipmentId;
  }

  hasTxHash(txHash: string): Promise<boolean> {
    return Promise.resolve(this.events.some((event) => event.txHash === txHash));
  }

  hasEventLog(txHash: string, logIndex: number): Promise<boolean> {
    return Promise.resolve(
      this.events.some((event) => event.txHash === txHash && event.logIndex === logIndex),
    );
  }

  getSyncState(): Promise<SyncStateRow | null> {
    return Promise.resolve(this.syncState);
  }

  equipmentStats(): Promise<EquipmentStats[]> {
    const stats = [...this.equipment.entries()]
      .toSorted(([a], [b]) => Number(BigInt(b) - BigInt(a)))
      .map(([equipmentId, equipmentName]) => {
        const rows = [...this.badges.values()].filter((row) => row.equipmentId === equipmentId);
        return {
          equipmentId,
          equipmentName,
          issuedCount: rows.length,
          rented: rows.some((row) => row.status === "RENTED"),
        };
      });
    return Promise.resolve(stats);
  }

  requestStatusCounts(): Promise<RequestStatusCounts> {
    const counts: RequestStatusCounts = { REQUESTED: 0, ISSUED: 0, RENTED: 0, RETURNED: 0 };
    for (const requestId of this.requestIds) {
      const matched = [...this.badges.values()]
        .filter((row) => row.requestId === requestId)
        .toSorted((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
      const status: SharedBadgeStatusCode | null = matched[0]?.status ?? null;
      if (status === null) {
        counts.REQUESTED += 1;
      } else {
        counts[status] += 1;
      }
    }
    return Promise.resolve(counts);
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
