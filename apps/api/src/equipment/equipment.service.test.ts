import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, test } from "vitest";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { BadgesService } from "../badges/badges.service.ts";
import { EquipmentCategoryRepository } from "../equipment-categories/equipment-category.repository.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import { PhotoStorage } from "../infra/r2/photo/photo.storage.ts";
import { RequestsRepository } from "../requests/requests.repository.ts";
import {
  FakeChainService,
  FakePhotoStorage,
  InMemoryBadgesRepository,
  InMemoryEquipmentCategoryRepository,
  InMemoryEquipmentRepository,
  InMemoryRequestsRepository,
  InMemoryUsersRepository,
} from "../testing/fakes.ts";
import { TEST_CONFIG } from "../testing/test-app.ts";
import type { User } from "../users/users.repository.ts";
import { UsersRepository } from "../users/users.repository.ts";
import { EquipmentRepository } from "./equipment.repository.ts";
import { EquipmentService } from "./equipment.service.ts";
import type { ValidPhoto } from "./photo/photo.ts";

const PNG: ValidPhoto = { bytes: Uint8Array.from([1, 2, 3]), contentType: "image/png" };
const JPEG: ValidPhoto = { bytes: Uint8Array.from([4, 5, 6]), contentType: "image/jpeg" };

const ADMIN: User = {
  id: "00000000-0000-7000-8000-000000000001",
  name: "관리자",
  department: "운영",
  contact: "010-1234-5678",
  walletAddress: `0x${"1".repeat(40)}`,
  isUser: true,
};
const RENTER: User = {
  id: "00000000-0000-7000-8000-000000000003",
  name: "대여자",
  department: "개발",
  contact: "010-1234-5678",
  walletAddress: `0x${"3".repeat(40)}`,
  isUser: true,
};

describe("EquipmentService", () => {
  let repository: InMemoryEquipmentRepository;
  let photos: FakePhotoStorage;
  let service: EquipmentService;
  let chain: FakeChainService;

  beforeEach(async () => {
    repository = new InMemoryEquipmentRepository();
    const categories = new InMemoryEquipmentCategoryRepository(repository);
    photos = new FakePhotoStorage();
    chain = new FakeChainService();
    chain.admins.add(ADMIN.walletAddress);
    const badges = new InMemoryBadgesRepository();
    const moduleRef = await Test.createTestingModule({
      providers: [
        EquipmentService,
        { provide: EquipmentRepository, useValue: repository },
        { provide: PhotoStorage, useValue: photos },
        { provide: ChainService, useValue: chain },
        { provide: BadgesRepository, useValue: badges },
        { provide: BadgesService, useValue: new BadgesService(badges, chain, TEST_CONFIG) },
        { provide: UsersRepository, useValue: new InMemoryUsersRepository() },
        { provide: RequestsRepository, useValue: new InMemoryRequestsRepository() },
        { provide: EquipmentCategoryRepository, useValue: categories },
      ],
    }).compile();
    moduleRef.useLogger(false);
    service = moduleRef.get(EquipmentService);
  });

  describe("등록", () => {
    test("사진 없는 장비를 저장한다(R2를 쓰지 않는다)", async () => {
      const created = await service.create({ name: "노트북" });

      expect(created).toEqual({
        id: "1",
        name: "노트북",
        photoId: null,
        categoryId: null,
        categoryName: null,
        suspended: false,
      });
      expect(photos.calls).toEqual([]);
    });

    test("사진을 R2에 저장하고 DB에는 식별자만 둔다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });

      expect(created.photoId).toMatch(/^[0-9a-f-]{36}$/);
      expect(photos.objects.get(created.photoId ?? "")).toEqual({
        bytes: PNG.bytes,
        contentType: "image/png",
      });
      expect(await repository.findById(created.id)).toEqual(created);
    });

    test("사진 저장이 실패하면 장비를 만들지 않는다", async () => {
      photos.failPut = true;

      await expect(service.create({ name: "카메라", photo: PNG })).rejects.toThrow();
      expect((await repository.search({ limit: 10, offset: 0 })).total).toBe(0);
    });

    test("DB 저장이 실패하면 올린 객체를 지운다", async () => {
      repository.failWrites = true;

      await expect(service.create({ name: "카메라", photo: PNG })).rejects.toThrow("DB 쓰기 실패");
      expect(photos.objects.size).toBe(0);
      expect(photos.calls.map((call) => call.split(" ")[0])).toEqual(["put", "delete"]);
    });
  });

  describe("수정", () => {
    test("장비명만 바꾸면 사진은 그대로다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      photos.calls.length = 0;

      const updated = await service.update(created.id, { name: "카메라 2" });

      expect(updated).toEqual({ ...created, name: "카메라 2" });
      expect(photos.calls).toEqual([]);
    });

    test("사진 교체: 새 객체 저장 → DB 갱신 → 이전 객체 삭제", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      const oldId = created.photoId ?? "";
      photos.calls.length = 0;

      const updated = await service.update(created.id, { photo: JPEG });

      const newId = updated?.photoId ?? "";
      expect(newId).not.toBe(oldId);
      expect(updated?.name).toBe("카메라");
      expect(photos.calls).toEqual([`put ${newId}`, `delete ${oldId}`]);
      expect([...photos.objects.keys()]).toEqual([newId]);
      expect(photos.objects.get(newId)?.contentType).toBe("image/jpeg");
      expect((await repository.findById(created.id))?.photoId).toBe(newId);
    });

    test("사진이 없던 장비에 사진을 더하면 지울 객체가 없다", async () => {
      const created = await service.create({ name: "삼각대" });

      const updated = await service.update(created.id, { name: "삼각대 L", photo: PNG });

      expect(updated?.name).toBe("삼각대 L");
      expect(photos.calls).toEqual([`put ${updated?.photoId}`]);
    });

    test("새 객체 저장이 실패하면 DB와 이전 사진은 그대로다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      photos.failPut = true;

      await expect(service.update(created.id, { photo: JPEG })).rejects.toThrow();
      expect(await repository.findById(created.id)).toEqual(created);
      expect([...photos.objects.keys()]).toEqual([created.photoId]);
    });

    test("DB 갱신이 실패하면 새 객체를 지우고 이전 사진은 그대로다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      repository.failWrites = true;

      await expect(service.update(created.id, { photo: JPEG })).rejects.toThrow("DB 쓰기 실패");
      expect((await repository.findById(created.id))?.photoId).toBe(created.photoId);
      expect([...photos.objects.keys()]).toEqual([created.photoId]);
    });

    test("이전 객체 삭제가 실패해도 수정은 성공이고 DB는 새 사진을 가리킨다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      photos.failDelete = true;

      const updated = await service.update(created.id, { photo: JPEG });

      expect(updated?.photoId).not.toBe(created.photoId);
      expect((await repository.findById(created.id))?.photoId).toBe(updated?.photoId);
      // 참조되지 않는 이전 객체만 남는다.
      expect(photos.objects.size).toBe(2);
    });

    test("없는 장비는 null이고 사진을 올리지 않는다", async () => {
      expect(await service.update("999", { name: "x", photo: PNG })).toBeNull();
      expect(await service.update("999", { name: "x" })).toBeNull();
      expect(photos.calls).toEqual([]);
    });
  });

  describe("사진 조회", () => {
    test("저장한 내용과 Content-Type을 돌려준다", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });

      expect(await service.getPhoto(created.id)).toEqual({
        bytes: PNG.bytes,
        contentType: "image/png",
      });
    });

    test("장비가 없거나 사진이 없으면 null", async () => {
      const created = await service.create({ name: "삼각대" });

      expect(await service.getPhoto(created.id)).toBeNull();
      expect(await service.getPhoto("999")).toBeNull();
      expect(photos.calls).toEqual([]);
    });

    test("DB가 가리키는 객체가 R2에 없으면 null", async () => {
      const created = await service.create({ name: "카메라", photo: PNG });
      photos.objects.clear();

      expect(await service.getPhoto(created.id)).toBeNull();
    });
  });

  describe("목록", () => {
    beforeEach(async () => {
      for (const name of ["노트북 A", "노트북 B", "카메라"]) {
        await service.create({ name });
      }
    });

    test("검색어가 없으면 전체를 최근 등록 순으로 돌려준다", async () => {
      const page = await service.search(ADMIN, undefined, { page: 1, size: 10 });

      expect(page).toMatchObject({ total: 3, page: 1, size: 10 });
      expect(page.items.map((item) => item.name)).toEqual(["카메라", "노트북 B", "노트북 A"]);
    });

    test("장비명으로 검색한다(검색어의 앞뒤 공백은 없앤다)", async () => {
      const page = await service.search(ADMIN, "  노트북 ", { page: 1, size: 10 });
      expect(page.items.map((item) => item.name)).toEqual(["노트북 B", "노트북 A"]);
      expect((await service.search(ADMIN, "   ", { page: 1, size: 10 })).total).toBe(3);
    });

    test("대여 가능 여부를 돌려준다", async () => {
      repository.unavailable.add("2");

      const page = await service.search(ADMIN, undefined, { page: 1, size: 10 });
      expect(page.items.map((item) => [item.id, item.available])).toEqual([
        ["3", true],
        ["2", false],
        ["1", true],
      ]);
    });

    test("페이지 번호와 크기로 나눈다", async () => {
      const second = await service.search(ADMIN, undefined, { page: 2, size: 2 });
      expect(second).toMatchObject({ total: 3, page: 2, size: 2 });
      expect(second.items.map((item) => item.name)).toEqual(["노트북 A"]);
    });
  });

  describe("사용 중지·재개", () => {
    beforeEach(async () => {
      for (const name of ["노트북 A", "노트북 B", "카메라"]) {
        await service.create({ name });
      }
    });

    test("중지하면 suspended가 true가 되고 장비 행·사진 식별자는 그대로다", async () => {
      const before = await repository.findById("2");
      const suspended = await service.suspend("2");

      expect(suspended).toEqual({ ...before, suspended: true });
      expect(await repository.findById("2")).toEqual(suspended);
      expect(photos.calls).toEqual([]);
    });

    test("컨트랙트에 유효 대여권이 있으면 equipment-badge-active로 막는다", async () => {
      for (const status of [1, 2]) {
        chain.badges.set("7", {
          requestId: "1",
          equipmentId: "2",
          renter: RENTER.walletAddress,
          status,
        });
        await expect(service.suspend("2")).rejects.toMatchObject({
          code: "equipment-badge-active",
        });
        expect((await repository.findById("2"))?.suspended).toBe(false);
      }
    });

    test("반납된 배지만 있으면 중지할 수 있다", async () => {
      chain.badges.set("7", {
        requestId: "1",
        equipmentId: "2",
        renter: RENTER.walletAddress,
        status: 3,
      });

      expect((await service.suspend("2"))?.suspended).toBe(true);
    });

    test("이미 중지된 장비는 컨트랙트를 읽지 않고 그대로 돌려준다", async () => {
      await service.suspend("2");
      chain.unavailable = true;

      expect((await service.suspend("2"))?.suspended).toBe(true);
    });

    test("노드를 읽지 못하면 chain-unavailable이고 중지하지 않는다", async () => {
      chain.unavailable = true;

      await expect(service.suspend("2")).rejects.toMatchObject({ code: "chain-unavailable" });
      expect((await repository.findById("2"))?.suspended).toBe(false);
    });

    test("재개하면 suspended가 false가 된다. 중지되지 않은 장비는 그대로다", async () => {
      await service.suspend("2");

      expect((await service.resume("2"))?.suspended).toBe(false);
      expect((await service.resume("2"))?.suspended).toBe(false);
    });

    test("없는 장비는 null이다", async () => {
      expect(await service.suspend("99")).toBeNull();
      expect(await service.resume("99")).toBeNull();
    });

    test("중지 장비는 목록에 남고 대여 불가(available: false)다. 관리자 목록만 isAdmin이 true다", async () => {
      await service.suspend("2");

      const admin = await service.search(ADMIN, undefined, { page: 1, size: 10 });
      expect(admin.isAdmin).toBe(true);
      expect(admin.total).toBe(3);
      expect(admin.items.map((item) => [item.id, item.suspended, item.available])).toEqual([
        ["3", false, true],
        ["2", true, false],
        ["1", false, true],
      ]);

      const renter = await service.search(RENTER, undefined, { page: 1, size: 10 });
      expect(renter.isAdmin).toBe(false);
      expect(renter.total).toBe(3);
      expect(renter.items.map((item) => [item.id, item.available])).toEqual([
        ["3", true],
        ["2", false],
        ["1", true],
      ]);
    });

    test("목록은 노드를 읽지 못하면 chain-unavailable이다(관리자 여부를 읽는다)", async () => {
      chain.unavailable = true;

      await expect(service.search(RENTER, undefined, { page: 1, size: 10 })).rejects.toMatchObject({
        code: "chain-unavailable",
      });
    });

    test("재개하면 목록에서 다시 대여 가능이다", async () => {
      await service.suspend("2");
      await service.resume("2");

      const page = await service.search(ADMIN, undefined, { page: 1, size: 10 });
      expect(page.items.find((item) => item.id === "2")).toMatchObject({
        suspended: false,
        available: true,
      });
    });

    test("대여자도 중지 장비 상세를 본다. available: false만 있고 suspended·holder 필드가 없다", async () => {
      await service.suspend("2");

      const detail = await service.getDetail(RENTER, "2");
      expect(detail).toMatchObject({ id: "2", available: false });
      expect(detail).not.toHaveProperty("suspended");
      expect(detail).not.toHaveProperty("holder");
    });

    test("대여자 상세: 중지되지 않은 장비에도 suspended 필드가 없다", async () => {
      const detail = await service.getDetail(RENTER, "1");
      expect(detail).toMatchObject({ id: "1", available: true });
      expect(detail).not.toHaveProperty("suspended");
    });

    test("관리자 상세: 대여 중 장비도 suspended를 준다", async () => {
      chain.badges.set("7", {
        requestId: "1",
        equipmentId: "1",
        renter: RENTER.walletAddress,
        status: 2,
      });

      const detail = await service.getDetail(ADMIN, "1");
      expect(detail).toMatchObject({ id: "1", suspended: false, available: false });
      expect(detail.holder).toMatchObject({ badgeId: "7", badgeStatus: "RENTED" });
    });

    test("관리자 상세: 중지 장비는 대여 불가이고 holder는 null이다", async () => {
      await service.suspend("2");

      const detail = await service.getDetail(ADMIN, "2");
      expect(detail).toMatchObject({ id: "2", suspended: true, available: false, holder: null });
    });

    test("DB 쓰기가 실패하면 오류를 그대로 낸다", async () => {
      repository.failWrites = true;

      await expect(service.suspend("2")).rejects.toThrow("DB 쓰기 실패");
    });
  });
});
