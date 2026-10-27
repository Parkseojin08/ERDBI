import "reflect-metadata";
import type { BadgeStatusCode } from "@erbdi/shared";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { BadgesRepository } from "../badges/badges.repository.ts";
import { BadgesService } from "../badges/badges.service.ts";
import { ChainService } from "../infra/chain/chain.service.ts";
import {
  FakeChainService,
  InMemoryBadgesRepository,
  InMemoryRequestsRepository,
} from "../testing/fakes.ts";
import { TEST_CONFIG } from "../testing/test-app.ts";
import type { User } from "../users/users.repository.ts";
import { RequestsRepository } from "./requests.repository.ts";
import { RequestsService } from "./requests.service.ts";

function user(id: string, addressDigit: string): User {
  return {
    id,
    name: `사용자 ${id}`,
    department: "부서",
    contact: "010-1234-5678",
    walletAddress: `0x${addressDigit.repeat(40)}`,
    isUser: true,
  };
}

const ADMIN = user("admin", "a");
const ALICE = user("alice", "b");
const BOB = user("bob", "c");
const PAGE = { page: 1, size: 10 };

describe("RequestsService", () => {
  let repository: InMemoryRequestsRepository;
  let chain: FakeChainService;
  let badges: InMemoryBadgesRepository;
  let service: RequestsService;

  beforeEach(async () => {
    repository = new InMemoryRequestsRepository();
    repository.equipment.set("1", "노트북").set("2", "카메라");
    for (const { isUser: _isUser, ...requester } of [ADMIN, ALICE, BOB]) {
      repository.users.set(requester.id, requester);
    }
    chain = new FakeChainService();
    chain.admins.add(ADMIN.walletAddress);
    badges = new InMemoryBadgesRepository();
    const moduleRef = await Test.createTestingModule({
      providers: [
        RequestsService,
        { provide: RequestsRepository, useValue: repository },
        { provide: ChainService, useValue: chain },
        { provide: BadgesRepository, useValue: badges },
        { provide: BadgesService, useValue: new BadgesService(badges, chain, TEST_CONFIG) },
      ],
    }).compile();
    service = moduleRef.get(RequestsService);
  });

  describe("신청", () => {
    test("등록한 직후에는 배지가 없다(상태 = 신청)", async () => {
      const created = await service.create(ALICE, { equipmentId: "1", reason: "촬영" });

      expect(created).toEqual({
        id: "1",
        equipmentId: "1",
        equipmentName: "노트북",
        reason: "촬영",
        requester: {
          id: "alice",
          name: "사용자 alice",
          department: "부서",
          contact: "010-1234-5678",
          walletAddress: ALICE.walletAddress,
        },
        badgeStatus: null,
      });
    });

    test("없는 장비는 null이고 신청을 만들지 않는다", async () => {
      expect(await service.create(ALICE, { equipmentId: "999", reason: "촬영" })).toBeNull();
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(0);
    });

    test("사본이 대여 불가여도 컨트랙트에 유효 대여권이 없으면 신청을 만든다(컨트랙트 기준)", async () => {
      // 수집기가 늦어 사본은 대여 중인데 컨트랙트는 이미 반납한 구간이다.
      repository.unavailableEquipment.add("1");
      chain.badges.set("7", {
        requestId: "70",
        equipmentId: "1",
        renter: BOB.walletAddress,
        status: 3, // Returned
      });
      const reads = vi.spyOn(chain, "activeBadgeIdByEquipment");

      const created = await service.create(ALICE, { equipmentId: "1", reason: "촬영" });

      expect(created).toMatchObject({ equipmentId: "1", reason: "촬영", badgeStatus: null });
      expect(reads).toHaveBeenCalledExactlyOnceWith(1n);
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(1);
    });

    test.each([
      ["발급(ISSUED)", 1],
      ["대여 중(RENTED)", 2],
    ])(
      "사본이 대여 불가이고 컨트랙트에 유효 대여권(%s)이 있으면 equipment-unavailable이고 신청을 만들지 않는다",
      async (_name, status) => {
        repository.unavailableEquipment.add("1");
        chain.badges.set("7", {
          requestId: "70",
          equipmentId: "1",
          renter: BOB.walletAddress,
          status,
        });

        await expect(
          service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
        ).rejects.toMatchObject({ code: "equipment-unavailable" });
        expect((await service.search(ADMIN, {}, PAGE)).total).toBe(0);
        // 다른 장비는 신청할 수 있다.
        expect(await service.create(ALICE, { equipmentId: "2", reason: "촬영" })).not.toBeNull();
      },
    );

    test("사본이 대여 불가이고 노드를 읽지 못하면 chain-unavailable이고 신청을 만들지 않는다", async () => {
      repository.unavailableEquipment.add("1");
      chain.unavailable = true;

      await expect(
        service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
      ).rejects.toMatchObject({ code: "chain-unavailable" });

      chain.unavailable = false;
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(0);
    });

    test("사본이 대여 가능하면 컨트랙트를 읽지 않고 만든다(노드가 내려가 있어도 된다)", async () => {
      chain.unavailable = true;
      const reads = vi.spyOn(chain, "activeBadgeIdByEquipment");

      expect(await service.create(ALICE, { equipmentId: "1", reason: "노드 없이" })).not.toBeNull();
      expect(reads).not.toHaveBeenCalled();
    });

    test("컨트랙트에서 반납되면 사본이 대여 불가로 남아 있어도 다시 신청할 수 있다", async () => {
      repository.unavailableEquipment.add("1");
      chain.badges.set("7", {
        requestId: "70",
        equipmentId: "1",
        renter: BOB.walletAddress,
        status: 2,
      });
      await expect(service.create(ALICE, { equipmentId: "1", reason: "a" })).rejects.toThrow();

      chain.badges.set("7", {
        requestId: "70",
        equipmentId: "1",
        renter: BOB.walletAddress,
        status: 3,
      });
      expect(await service.create(ALICE, { equipmentId: "1", reason: "a" })).not.toBeNull();
    });

    test("사용 중지 장비는 대여 불가와 같은 equipment-unavailable로 거부하고 신청을 만들지 않는다", async () => {
      repository.suspendedEquipment.add("1");
      const reads = vi.spyOn(chain, "activeBadgeIdByEquipment");

      await expect(
        service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
      ).rejects.toMatchObject({ code: "equipment-unavailable" });
      expect(reads).not.toHaveBeenCalled();
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(0);
    });

    test("사용 중지 판정은 컨트랙트를 읽지 않아 노드가 내려가 있어도 equipment-unavailable이다", async () => {
      repository.suspendedEquipment.add("1");
      repository.unavailableEquipment.add("1");
      chain.unavailable = true;
      const reads = vi.spyOn(chain, "activeBadgeIdByEquipment");

      await expect(
        service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
      ).rejects.toMatchObject({ code: "equipment-unavailable" });
      expect(reads).not.toHaveBeenCalled();
    });

    test("사용 중지와 대여 불가가 겹쳐도 equipment-unavailable 하나다", async () => {
      repository.suspendedEquipment.add("1");
      repository.unavailableEquipment.add("1");
      chain.badges.set("7", {
        requestId: "70",
        equipmentId: "1",
        renter: BOB.walletAddress,
        status: 2,
      });

      await expect(
        service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
      ).rejects.toMatchObject({ code: "equipment-unavailable" });
    });

    test("사용 중지이면 컨트랙트에 유효 대여권이 없어도 equipment-unavailable이다", async () => {
      repository.suspendedEquipment.add("1");

      await expect(
        service.create(ALICE, { equipmentId: "1", reason: "촬영" }),
      ).rejects.toMatchObject({ code: "equipment-unavailable" });
    });

    test("없는 장비는 사용 중지 검사 전에 null이다", async () => {
      repository.suspendedEquipment.add("999");
      expect(await service.create(ALICE, { equipmentId: "999", reason: "a" })).toBeNull();
    });

    test("재개하면 다시 신청할 수 있다", async () => {
      repository.suspendedEquipment.add("1");
      await expect(service.create(ALICE, { equipmentId: "1", reason: "a" })).rejects.toThrow();

      repository.suspendedEquipment.delete("1");
      expect(await service.create(ALICE, { equipmentId: "1", reason: "a" })).not.toBeNull();
    });

    test("없는 장비는 대여 불가 검사 전에 null이다", async () => {
      repository.unavailableEquipment.add("999");
      expect(await service.create(ALICE, { equipmentId: "999", reason: "a" })).toBeNull();
    });

    describe("사람당 같은 장비에 진행 중인 신청 1건(사용자 결정 2026-10-27)", () => {
      test.each([
        ["신청(배지 없음)", null],
        ["발급(ISSUED)", "ISSUED"],
        ["대여 중(RENTED)", "RENTED"],
      ] as const)(
        "기존 신청이 %s이면 request-in-progress이고 신청을 만들지 않는다",
        async (_name, status) => {
          const first = await service.create(ALICE, { equipmentId: "1", reason: "첫 번째" });
          if (status !== null) {
            repository.badges.set(first?.id ?? "", status);
          }

          await expect(
            service.create(ALICE, { equipmentId: "1", reason: "두 번째" }),
          ).rejects.toMatchObject({ code: "request-in-progress" });
          expect((await service.search(ADMIN, {}, PAGE)).total).toBe(1);
        },
      );

      test("기존 신청이 반납(RETURNED)이면 다시 신청할 수 있다", async () => {
        const first = await service.create(ALICE, { equipmentId: "1", reason: "첫 번째" });
        repository.badges.set(first?.id ?? "", "RETURNED");

        const second = await service.create(ALICE, { equipmentId: "1", reason: "두 번째" });

        expect(second).toMatchObject({ equipmentId: "1", reason: "두 번째", badgeStatus: null });
        expect((await service.search(ADMIN, {}, PAGE)).total).toBe(2);
      });

      test("다른 장비, 다른 사람의 신청은 막지 않는다", async () => {
        await service.create(ALICE, { equipmentId: "1", reason: "앨리스 노트북" });

        expect(
          await service.create(ALICE, { equipmentId: "2", reason: "앨리스 카메라" }),
        ).not.toBeNull();
        expect(await service.create(BOB, { equipmentId: "1", reason: "밥 노트북" })).not.toBeNull();
        expect((await service.search(ADMIN, {}, PAGE)).total).toBe(3);
      });

      test("없는 장비는 진행 중 검사 전에 null이다", async () => {
        const check = vi.spyOn(repository, "hasRequestInProgress");
        expect(await service.create(ALICE, { equipmentId: "999", reason: "a" })).toBeNull();
        expect(check).not.toHaveBeenCalled();
      });

      test("사용 중지가 진행 중 신청보다 먼저다(equipment-unavailable)", async () => {
        await service.create(ALICE, { equipmentId: "1", reason: "첫 번째" });
        repository.suspendedEquipment.add("1");

        await expect(
          service.create(ALICE, { equipmentId: "1", reason: "두 번째" }),
        ).rejects.toMatchObject({ code: "equipment-unavailable" });
      });

      test("진행 중 신청이 대여 불가 판정보다 먼저이고 컨트랙트를 읽지 않는다", async () => {
        const first = await service.create(ALICE, { equipmentId: "1", reason: "첫 번째" });
        repository.badges.set(first?.id ?? "", "RENTED");
        repository.unavailableEquipment.add("1");
        chain.unavailable = true;
        const reads = vi.spyOn(chain, "activeBadgeIdByEquipment");

        await expect(
          service.create(ALICE, { equipmentId: "1", reason: "두 번째" }),
        ).rejects.toMatchObject({ code: "request-in-progress" });
        expect(reads).not.toHaveBeenCalled();
      });

      test("사전 검사를 지나도 저장소가 잠금 안에서 진행 중을 찾으면 request-in-progress다(동시 요청)", async () => {
        await service.create(ALICE, { equipmentId: "1", reason: "먼저 들어온 요청" });
        // 사전 검사 시점에는 아직 없던 것처럼 둔다.
        vi.spyOn(repository, "hasRequestInProgress").mockResolvedValueOnce(false);

        await expect(
          service.create(ALICE, { equipmentId: "1", reason: "늦게 들어온 요청" }),
        ).rejects.toMatchObject({ code: "request-in-progress" });
        expect((await service.search(ADMIN, {}, PAGE)).total).toBe(1);
      });
    });
  });

  describe("목록", () => {
    beforeEach(async () => {
      await service.create(ALICE, { equipmentId: "1", reason: "a1" }); // 1
      await service.create(BOB, { equipmentId: "1", reason: "b1" }); // 2
      await service.create(ALICE, { equipmentId: "2", reason: "a2" }); // 3
      await service.create(BOB, { equipmentId: "2", reason: "b2" }); // 4
      repository.badges.set("1", "RENTED").set("2", "ISSUED").set("4", "RETURNED");
    });

    test("대여자는 본인 신청만 본다", async () => {
      const page = await service.search(ALICE, {}, PAGE);

      expect(page).toMatchObject({ total: 2, page: 1, size: 10 });
      expect(page.items.map((item) => item.reason)).toEqual(["a2", "a1"]);
      expect(page.items.every((item) => item.requester.id === "alice")).toBe(true);
    });

    test("관리자는 전체를 본다", async () => {
      const page = await service.search(ADMIN, {}, PAGE);
      expect(page.items.map((item) => item.reason)).toEqual(["b2", "a2", "b1", "a1"]);
    });

    test("상태는 배지 사본으로 계산한다", async () => {
      const page = await service.search(ADMIN, {}, PAGE);
      expect(page.items.map((item) => [item.id, item.badgeStatus])).toEqual([
        ["4", "RETURNED"],
        ["3", null],
        ["2", "ISSUED"],
        ["1", "RENTED"],
      ]);
    });

    test("배지 상태로 거른다. null은 배지 없음(신청)", async () => {
      const cases: [BadgeStatusCode | null, string][] = [
        [null, "3"],
        ["ISSUED", "2"],
        ["RENTED", "1"],
        ["RETURNED", "4"],
      ];
      for (const [badgeStatus, id] of cases) {
        const page = await service.search(ADMIN, { badgeStatus }, PAGE);
        expect(page.items.map((item) => item.id)).toEqual([id]);
        expect(page.total).toBe(1);
      }
    });

    test("대여자의 거름도 본인 신청 안에서만 한다", async () => {
      expect((await service.search(ALICE, { badgeStatus: "ISSUED" }, PAGE)).items).toEqual([]);
      expect((await service.search(BOB, { badgeStatus: "ISSUED" }, PAGE)).total).toBe(1);
    });

    test("관리자 여부는 요청마다 컨트랙트로 확인하고 해제가 바로 반영된다", async () => {
      const calls = chain.calls;
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(4);

      chain.admins.delete(ADMIN.walletAddress);
      expect((await service.search(ADMIN, {}, PAGE)).total).toBe(0);
      expect(chain.calls).toBe(calls + 2);
    });

    test("노드를 읽지 못하면 chain-unavailable이고 목록을 돌려주지 않는다", async () => {
      chain.unavailable = true;
      await expect(service.search(ADMIN, {}, PAGE)).rejects.toMatchObject({
        code: "chain-unavailable",
      });
    });

    test("관리자는 renterId로 대여자 한 명의 신청만 본다", async () => {
      const page = await service.search(ADMIN, { renterId: "bob" }, PAGE);
      expect(page.items.map((item) => item.reason)).toEqual(["b2", "b1"]);
      expect(page.total).toBe(2);
    });

    test("관리자의 renterId는 배지 상태 거름과 함께 쓴다", async () => {
      const page = await service.search(ADMIN, { renterId: "alice", badgeStatus: "RENTED" }, PAGE);
      expect(page.items.map((item) => item.reason)).toEqual(["a1"]);
    });

    test("대여자의 renterId는 무시하고 본인 신청만 본다", async () => {
      const page = await service.search(ALICE, { renterId: "bob" }, PAGE);
      expect(page.total).toBe(2);
      expect(page.items.every((item) => item.requester.id === "alice")).toBe(true);
    });

    describe("부서 거름", () => {
      // 캐럴은 다른 부서(연구팀)다. 앨리스·밥·관리자는 "부서"다.
      const CAROL = { ...user("carol", "d"), department: "연구팀" };

      beforeEach(async () => {
        const { isUser: _isUser, ...requester } = CAROL;
        repository.users.set(CAROL.id, requester);
        await service.create(CAROL, { equipmentId: "1", reason: "c1" }); // 5
        await service.create(CAROL, { equipmentId: "2", reason: "c2" }); // 6
        repository.badges.set("6", "RENTED");
      });

      test("관리자는 department와 정확히 같은 부서 신청자의 신청만 본다", async () => {
        const page = await service.search(ADMIN, { department: "연구팀" }, PAGE);
        expect(page.items.map((item) => item.reason)).toEqual(["c2", "c1"]);
        expect(page.total).toBe(2);
        expect((await service.search(ADMIN, { department: "부서" }, PAGE)).total).toBe(4);
      });

      test("없는 부서·부분 일치는 빈 목록이다", async () => {
        for (const department of ["없는 부서", "연구", "연구팀 "]) {
          const page = await service.search(ADMIN, { department }, PAGE);
          expect(page).toMatchObject({ items: [], total: 0 });
        }
      });

      test("관리자의 department는 배지 상태·renterId와 함께 쓴다", async () => {
        const rented = await service.search(
          ADMIN,
          { department: "연구팀", badgeStatus: "RENTED" },
          PAGE,
        );
        expect(rented.items.map((item) => item.reason)).toEqual(["c2"]);
        const carol = await service.search(
          ADMIN,
          { department: "연구팀", renterId: "carol" },
          PAGE,
        );
        expect(carol.total).toBe(2);
        const mismatch = await service.search(
          ADMIN,
          { department: "연구팀", renterId: "bob" },
          PAGE,
        );
        expect(mismatch).toMatchObject({ items: [], total: 0 });
      });

      test("대여자의 department는 무시하고 본인 신청만 본다", async () => {
        const page = await service.search(ALICE, { department: "연구팀" }, PAGE);
        expect(page.items.map((item) => item.reason)).toEqual(["a2", "a1"]);
        const own = await service.search(CAROL, { department: "부서" }, PAGE);
        expect(own.items.map((item) => item.reason)).toEqual(["c2", "c1"]);
      });

      test("department 결과를 페이지로 나눈다", async () => {
        const page = await service.search(ADMIN, { department: "연구팀" }, { page: 2, size: 1 });
        expect(page).toMatchObject({ total: 2, page: 2, size: 1 });
        expect(page.items.map((item) => item.reason)).toEqual(["c1"]);
      });
    });

    test("페이지 번호와 크기로 나눈다", async () => {
      const page = await service.search(ADMIN, {}, { page: 2, size: 3 });
      expect(page).toMatchObject({ total: 4, page: 2, size: 3 });
      expect(page.items.map((item) => item.id)).toEqual(["1"]);
    });
  });
});
