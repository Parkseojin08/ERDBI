// 장비 처리(백엔드 API 설계 4절 장비 사진, 5절). 권한 확인은 경로의 가드가 한다
// (등록·수정은 RequireAdmin, 조회는 RequireRegistered).
import { Injectable, Logger } from "@nestjs/common";
import { type Page, type PageRequest, toPageWindow } from "../common/pagination.ts";
import { PhotoStorage, type StoredPhoto } from "../infra/r2/photo.storage.ts";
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
}

/** 바꿀 값만 넣는다 */
export interface EquipmentChangesInput {
  readonly name?: string;
  readonly photo?: ValidPhoto;
}

@Injectable()
export class EquipmentService {
  private readonly logger = new Logger(EquipmentService.name);
  private readonly equipment: EquipmentRepository;
  private readonly photos: PhotoStorage;

  constructor(equipment: EquipmentRepository, photos: PhotoStorage) {
    this.equipment = equipment;
    this.photos = photos;
  }

  /** 등록. 사진이 있으면 R2에 먼저 저장하고 DB에는 식별자만 둔다. */
  async create(input: NewEquipmentInput): Promise<Equipment> {
    if (input.photo === undefined) {
      return this.equipment.create({ name: input.name, photoId: null });
    }
    const photoId = await this.storePhoto(input.photo);
    try {
      return await this.equipment.create({ name: input.name, photoId });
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
    if (input.photo === undefined) {
      const updated = await this.equipment.update(
        id,
        input.name === undefined ? {} : { name: input.name },
      );
      return updated?.equipment ?? null;
    }
    // 없는 장비에는 사진을 올리지 않는다.
    if ((await this.equipment.findById(id)) === null) {
      return null;
    }
    const photoId = await this.storePhoto(input.photo);
    let updated: Awaited<ReturnType<EquipmentRepository["update"]>>;
    try {
      updated = await this.equipment.update(id, {
        photoId,
        ...(input.name === undefined ? {} : { name: input.name }),
      });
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

  /** 장비명 검색 목록. 대여 가능 여부는 DB 사본이다. */
  async search(q: string | undefined, page: PageRequest): Promise<Page<EquipmentListItem>> {
    const keyword = q?.trim();
    const { items, total } = await this.equipment.search({
      ...toPageWindow(page),
      ...(keyword === undefined || keyword === "" ? {} : { q: keyword }),
    });
    return { items, total, page: page.page, size: page.size };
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
