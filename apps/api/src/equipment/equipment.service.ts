// 장비 처리(백엔드 API 설계 4절 장비 사진, 5절). 권한 확인은 경로의 가드가 한다
// (등록·수정은 RequireAdmin, 조회는 RequireRegistered).
import { badgeStatusCodeFromContract, type LowercaseAddress } from "@erbdi/shared";
import { Injectable, Logger } from "@nestjs/common";
import { isBadgeCopyStale } from "../badges/badge-copy.ts";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { BadgesService, isPendingForRenter } from "../badges/badges.service.ts";
import { type Page, type PageRequest, parseRowId, toPageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem.ts";
import { EquipmentCategoryRepository } from "../equipment-categories/equipment-category.repository.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import { PhotoStorage, type StoredPhoto } from "../infra/r2/photo.storage.ts";
import type { BadgeHistoryItemResponse } from "../requests/dto/request-detail.dto.ts";
import { RequestsRepository } from "../requests/requests.repository.ts";
import type { User } from "../users/users.repository.ts";
import { UsersRepository } from "../users/users.repository.ts";
import type { HolderMismatchReason } from "./dto/equipment-detail.dto.ts";
import {
  type Equipment,
  type EquipmentListItem,
  EquipmentRepository,
} from "./equipment.repository.ts";
import { newPhotoId, type ValidPhoto } from "./photo.ts";

export interface NewEquipmentInput {
  /** 장비명. 앞뒤 공백을 없애고 빈 값을 거부한 값(입력 검증을 거친 값) */
  readonly name: string;
  /** 사진은 선택이다 */
  readonly photo?: ValidPhoto;
  /** 분류 식별자. 없으면 미분류(2026-10-22 결정) */
  readonly categoryId?: string;
}

/**
 * 바꿀 값만 넣는다. categoryId는 undefined면 그대로 두고, null이면 미분류로 바꾼다.
 */
export interface EquipmentChangesInput {
  readonly name?: string;
  readonly photo?: ValidPhoto;
  readonly categoryId?: string | null;
}

/** 목록의 한 행: 처리 중 표시를 더한다 */
export interface EquipmentListItemWithPending extends EquipmentListItem {
  readonly pending: boolean;
}

/** 장비 상세. holder는 관리자 응답에만 있다(대여자 응답에는 필드 자체를 두지 않는다) */
export interface EquipmentDetail {
  readonly id: string;
  readonly name: string;
  readonly photoId: string | null;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  /** 사용 중지 여부. 관리자 응답에만 있다(대여자는 available만 본다) */
  readonly suspended?: boolean;
  readonly available: boolean;
  readonly pending: boolean;
  readonly holder?: {
    readonly badgeId: string;
    readonly borrower: {
      readonly address: LowercaseAddress;
      readonly name: string | null;
      readonly department: string | null;
      readonly contact: string | null;
    };
    readonly badgeStatus: "ISSUED" | "RENTED";
    readonly mismatch: boolean;
    readonly mismatchReasons: HolderMismatchReason[];
  } | null;
}

@Injectable()
export class EquipmentService {
  private readonly logger = new Logger(EquipmentService.name);
  private readonly equipment: EquipmentRepository;
  private readonly photos: PhotoStorage;
  private readonly badges: BadgesRepository;
  private readonly pending: BadgesService;
  private readonly chain: ChainService;
  private readonly users: UsersRepository;
  private readonly requests: RequestsRepository;
  private readonly categories: EquipmentCategoryRepository;

  constructor(
    equipment: EquipmentRepository,
    photos: PhotoStorage,
    badges: BadgesRepository,
    pending: BadgesService,
    chain: ChainService,
    users: UsersRepository,
    requests: RequestsRepository,
    categories: EquipmentCategoryRepository,
  ) {
    this.categories = categories;
    this.equipment = equipment;
    this.photos = photos;
    this.badges = badges;
    this.pending = pending;
    this.chain = chain;
    this.users = users;
    this.requests = requests;
  }

  /** 등록. 분류는 먼저 확인하고(없으면 사진을 올리기 전에 거부), 사진이 있으면 R2에 저장한 뒤 식별자만 둔다. */
  async create(input: NewEquipmentInput): Promise<Equipment> {
    const categoryId = await this.checkCategory(input.categoryId ?? null);
    if (input.photo === undefined) {
      return this.equipment.create({ name: input.name, photoId: null, categoryId });
    }
    const photoId = await this.storePhoto(input.photo);
    try {
      return await this.equipment.create({ name: input.name, photoId, categoryId });
    } catch (error) {
      await this.discardPhoto(photoId, "장비 등록 실패");
      throw error;
    }
  }

  /**
   * 수정. 사진 교체는 새 객체 저장 → DB 갱신 → 이전 객체 삭제 순서다.
   * 중간에 실패해도 DB는 있는 객체를 가리킨다. 이전 객체 삭제가 실패하면 참조되지 않는 객체만 남고
   * (r2:cleanup이 지운다) 요청은 성공이다. 장비가 없으면 null.
   */
  async update(id: string, input: EquipmentChangesInput): Promise<Equipment | null> {
    const changes = {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.categoryId === undefined
        ? {}
        : { categoryId: await this.checkCategory(input.categoryId) }),
    };
    if (input.photo === undefined) {
      const updated = await this.equipment.update(id, changes);
      return updated?.equipment ?? null;
    }
    // 없는 장비에는 사진을 올리지 않는다.
    if ((await this.equipment.findById(id)) === null) {
      return null;
    }
    const photoId = await this.storePhoto(input.photo);
    let updated: Awaited<ReturnType<EquipmentRepository["update"]>>;
    try {
      updated = await this.equipment.update(id, { ...changes, photoId });
    } catch (error) {
      await this.discardPhoto(photoId, "장비 수정 실패");
      throw error;
    }
    if (updated === null) {
      await this.discardPhoto(photoId, "수정할 장비 없음");
      return null;
    }
    if (updated.previousPhotoId !== null) {
      await this.discardPhoto(updated.previousPhotoId, "사진 교체");
    }
    return updated.equipment;
  }

  findById(id: string): Promise<Equipment | null> {
    return this.equipment.findById(id);
  }

  /**
   * 사용 중지(사용자 결정 2026-10-21). 장비 행·사진은 그대로 둔다. 장비가 없으면 null.
   * 이미 중지된 장비는 그대로 돌려준다(중지 시각을 바꾸지 않는다).
   * 컨트랙트에 유효 대여권(activeBadgeIdByEquipment != 0)이 있으면 equipment-badge-active(409)다.
   * 컨트랙트는 DB의 중지 여부를 모르므로 이 확인과 발급 사이의 경합은 막지 못한다(사전 검사).
   */
  async suspend(id: string): Promise<Equipment | null> {
    const equipment = await this.equipment.findById(id);
    if (equipment === null) {
      return null;
    }
    if (equipment.suspended) {
      return equipment;
    }
    if ((await this.chain.activeBadgeIdByEquipment(BigInt(id))) !== 0n) {
      throw new ProblemException("equipment-badge-active");
    }
    return this.equipment.setSuspended(id, true);
  }

  /** 사용 재개. 중지되지 않은 장비는 그대로 돌려준다. 장비가 없으면 null. */
  async resume(id: string): Promise<Equipment | null> {
    const equipment = await this.equipment.findById(id);
    if (equipment === null) {
      return null;
    }
    if (!equipment.suspended) {
      return equipment;
    }
    return this.equipment.setSuspended(id, false);
  }

  /** 사진. 장비가 없거나, 사진이 없거나, R2에 객체가 없으면 null. */
  async getPhoto(id: string): Promise<StoredPhoto | null> {
    const equipment = await this.equipment.findById(id);
    if (equipment === null || equipment.photoId === null) {
      return null;
    }
    const photo = await this.photos.get(equipment.photoId);
    if (photo === null) {
      this.logger.warn(`장비 ${id}의 사진 객체가 R2에 없다(${equipment.photoId})`);
    }
    return photo;
  }

  /**
   * 장비명 검색 목록. 대여 가능 여부는 DB 사본이다. 노드를 읽지 못하면 503이다.
   * 사용 중지 장비는 모든 역할의 목록에 남고 대여 불가(available: false)다(저장소가 계산한다).
   * 사용 중지 여부(suspended)는 관리자 응답에만 넣는다. 그래서 요청마다 컨트랙트에서 관리자 여부를 읽고
   * isAdmin으로 돌려준다(응답 모양은 컨트롤러가 정한다).
   * categoryId: 없으면 전체, null이면 미분류만, 식별자면 그 분류만. 역할과 관계없이 같다.
   */
  async search(
    user: User,
    q: string | undefined,
    page: PageRequest,
    categoryId?: string | null,
  ): Promise<Page<EquipmentListItemWithPending> & { syncPending: boolean; isAdmin: boolean }> {
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const overview = await this.pending.overview();
    const keyword = q?.trim();
    const { items, total } = await this.equipment.search({
      ...toPageWindow(page),
      ...(keyword === undefined || keyword === "" ? {} : { q: keyword }),
      ...(categoryId === undefined ? {} : { categoryId }),
    });
    return {
      items: items.map((item) => ({
        ...item,
        // 대여자에게는 본인 배지에 걸린 반영 대기만 처리 중으로 보인다(사용자 결정 2026-10-26).
        pending: isAdmin
          ? overview.reset || overview.equipmentIds.has(item.id)
          : isPendingForRenter(overview, user.walletAddress, item.id),
      })),
      total,
      page: page.page,
      size: page.size,
      syncPending: overview.reset,
      isAdmin,
    };
  }

  /**
   * 장비 상세(7.4·7.5절). 값의 원천은 컨트랙트다. 사본과 다르면 컨트랙트 값을 보이며 처리 중이다.
   * 대여자에게는 대여 가능·불가만 보이고 권한자 정보 필드 자체를 두지 않는다.
   * 사용 중지 장비도 이력 조회를 위해 상세를 보인다. 중지 장비는 컨트랙트에 유효 대여권이 없어도
   * 대여 불가(available: false)다. 사용 중지 여부(suspended)는 관리자 응답에만 넣는다.
   */
  async getDetail(user: User, id: string): Promise<EquipmentDetail> {
    const equipment = await this.equipment.findById(id);
    if (equipment === null) {
      throw new ProblemException("not-found");
    }
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const activeId = await this.chain.activeBadgeIdByEquipment(BigInt(id));
    if (activeId === 0n) {
      // 컨트랙트에 유효 대여권 없음. 사본이 있으면 수집기가 아직 지우지 않은 것이므로 처리 중이다.
      const copy = await this.badges.findEffectiveBadgeByEquipment(id);
      const base = {
        id: equipment.id,
        name: equipment.name,
        photoId: equipment.photoId,
        categoryId: equipment.categoryId,
        categoryName: equipment.categoryName,
        available: !equipment.suspended,
        // 대여자에게는 본인 배지의 사본일 때만 처리 중으로 보인다(사용자 결정 2026-10-26).
        pending: copy !== null && (isAdmin || copy.borrowerAddress === user.walletAddress),
      };
      return isAdmin ? { ...base, suspended: equipment.suspended, holder: null } : base;
    }
    const view = await this.chain.badgeOf(activeId);
    if (view === null) {
      throw new ProblemException("internal-error");
    }
    const status = badgeStatusCodeFromContract(view.status);
    if (status !== "ISSUED" && status !== "RENTED") {
      // 유효 대여권인데 상태가 유효 범위가 아니다. 정상 노드에서는 있을 수 없다.
      throw new ProblemException("internal-error");
    }
    const copy = await this.badges.findBadgeById(activeId.toString());
    // 대여자에게는 본인 배지(컨트랙트 또는 사본의 대여자)일 때만 처리 중으로 보인다(사용자 결정 2026-10-26).
    const pending =
      isBadgeCopyStale(copy, view, status) &&
      (isAdmin ||
        view.renter === user.walletAddress ||
        copy?.borrowerAddress === user.walletAddress);
    const base = {
      id: equipment.id,
      name: equipment.name,
      photoId: equipment.photoId,
      categoryId: equipment.categoryId,
      categoryName: equipment.categoryName,
      available: false,
      pending,
    };
    if (!isAdmin) {
      return base;
    }
    const borrower = await this.users.findByWalletAddress(view.renter);
    // 컨트랙트의 신청 식별자는 uint256이라 request.id(BIGINT) 범위를 넘을 수 있다(관리자가 컨트랙트를
    // 직접 호출한 경우). 범위 밖이면 그런 신청은 있을 수 없으므로 조회하지 않고 신청 없음으로 둔다.
    const holderRequestId = parseRowId(view.requestId);
    const holderRequest =
      holderRequestId === null ? null : await this.requests.findById(holderRequestId);
    const mismatchReasons = holderMismatchOf(view.equipmentId, view.renter, id, holderRequest);
    return {
      ...base,
      suspended: equipment.suspended,
      holder: {
        badgeId: activeId.toString(),
        borrower: {
          address: view.renter,
          name: borrower?.name ?? null,
          department: borrower?.department ?? null,
          contact: borrower?.contact ?? null,
        },
        badgeStatus: status,
        mismatch: mismatchReasons.length > 0,
        mismatchReasons,
      },
    };
  }

  /**
   * 장비별 배지 이력(7.7절). 관리자는 전체, 대여자는 본인 배지만 본다.
   * 블록·로그 순서의 flat 목록이다.
   */
  async getBadges(
    user: User,
    equipmentId: string,
    page: PageRequest,
  ): Promise<Page<BadgeHistoryItemResponse>> {
    if ((await this.equipment.findById(equipmentId)) === null) {
      throw new ProblemException("not-found");
    }
    const isAdmin = await this.chain.isAdmin(user.walletAddress);
    const { items, total } = await this.badges.findEventsPage({
      ...toPageWindow(page),
      equipmentId,
      ...(isAdmin ? {} : { borrowerAddress: user.walletAddress }),
    });
    return {
      items: items.map((event) => ({
        badgeId: event.badgeId,
        type: event.eventType,
        signer: event.signerAddress,
        blockTime: event.blockTime.toISOString(),
        txHash: event.txHash,
      })),
      total,
      page: page.page,
      size: page.size,
    };
  }

  /**
   * 분류 식별자 확인. null(미분류)은 그대로 두고, 없는 분류면 validation-failed(400)다.
   * 분류 목록에 있는 값만 장비에 쓴다(외래 키가 마지막으로 지킨다).
   */
  private async checkCategory(categoryId: string | null): Promise<string | null> {
    if (categoryId === null) {
      return null;
    }
    if ((await this.categories.findById(categoryId)) === null) {
      throw new ProblemException("validation-failed", {
        errors: [{ field: "categoryId", message: "없는 장비 분류다" }],
      });
    }
    return categoryId;
  }

  private async storePhoto(photo: ValidPhoto): Promise<string> {
    const photoId = newPhotoId();
    await this.photos.put(photoId, photo.bytes, photo.contentType);
    return photoId;
  }

  /** 쓰지 않게 된 객체를 지운다. 실패해도 요청 결과는 바꾸지 않는다(참조되지 않는 객체만 남는다). */
  private async discardPhoto(photoId: string, reason: string): Promise<void> {
    try {
      await this.photos.delete(photoId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`쓰지 않는 사진 객체를 지우지 못했다(${reason}, ${photoId}): ${message}`);
    }
  }
}

/** 권한자 정보의 불일치 사유. 신청이 없으면 missing-request만 담는다. */
function holderMismatchOf(
  badgeEquipmentId: string,
  badgeRenter: LowercaseAddress,
  equipmentId: string,
  holderRequest: {
    readonly equipmentId: string;
    readonly requester: { readonly walletAddress: LowercaseAddress };
  } | null,
): HolderMismatchReason[] {
  if (holderRequest === null) {
    return ["missing-request"];
  }
  const reasons: HolderMismatchReason[] = [];
  if (badgeEquipmentId !== holderRequest.equipmentId || holderRequest.equipmentId !== equipmentId) {
    reasons.push("equipment");
  }
  if (badgeRenter !== holderRequest.requester.walletAddress) {
    reasons.push("renter");
  }
  return reasons;
}
