// equipment·request 테이블 SQL을 실제 PostgreSQL에서 확인한다(DB 테이블 목록 3.2·3.3, DB 설계 3절).
// badge 행은 수집기가 쓰는 사본이다. 여기서는 상태 계산을 확인하려고 시험 데이터로만 넣고 지운다.
import { randomBytes, randomUUID } from "node:crypto";
import type { BadgeStatusCode } from "@erbdi/shared";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { EquipmentRepository } from "../src/equipment/equipment.repository.ts";
import { newPhotoId } from "../src/equipment/photo/photo.ts";
import {
  type RentalRequestSearch,
  RequestsRepository,
} from "../src/requests/requests.repository.ts";
import { UsersRepository } from "../src/users/users.repository.ts";
import { deleteUsers, loadTestConfig, newSession, randomAddress } from "./support.ts";

const PAGE = { limit: 50, offset: 0 };

/** 목록 결과의 신청 식별자(순서대로) */
function idsOf(result: { items: { id: string }[] }): string[] {
  return result.items.map((item) => item.id);
}

describe("EquipmentRepository·RequestsRepository (PostgreSQL)", () => {
  let pool: Pool;
  let equipment: EquipmentRepository;
  let requests: RequestsRepository;
  let users: UsersRepository;
  const equipmentIds: string[] = [];
  const addresses: string[] = [];
  const badgeIds: string[] = [];
  /** 다른 데이터와 겹치지 않게 장비명에 넣는 표시 */
  let marker: string;

  async function createEquipment(name: string, photoId: string | null = null) {
    const created = await equipment.create({ name: `${marker} ${name}`, photoId });
    equipmentIds.push(created.id);
    return created;
  }

  /** 신청 목록 검색. 쪽은 기본 PAGE다. */
  function searchRequests(filter: Omit<RentalRequestSearch, "limit" | "offset">, page = PAGE) {
    return requests.search({ ...page, ...filter });
  }

  async function searchNames(q: string): Promise<string[]> {
    return (await equipment.search({ ...PAGE, q })).items.map((item) => item.name);
  }

  async function createUser(name = "시험 사용자", department = "시험 부서") {
    const walletAddress = randomAddress();
    addresses.push(walletAddress);
    const user = await users.create(
      { name, department, contact: "010-0000-0000", walletAddress },
      newSession(),
    );
    if (user === null) {
      throw new Error("시험 사용자를 만들지 못했다");
    }
    return user;
  }

  /** 수집기가 쓰는 사본 행을 시험 데이터로 넣는다. 식별자는 실제 배지와 겹치지 않게 크게 잡는다. */
  async function insertBadge(requestId: string, equipmentId: string, status: BadgeStatusCode) {
    const id = BigInt(`0x${randomBytes(12).toString("hex")}`).toString();
    badgeIds.push(id);
    await pool.query(
      `INSERT INTO badge (id, request_id, equipment_id, borrower_address, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, requestId, equipmentId, randomAddress(), status],
    );
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: loadTestConfig().databaseUrl });
    equipment = new EquipmentRepository(pool);
    requests = new RequestsRepository(pool);
    users = new UsersRepository(pool);
  });

  afterEach(async () => {
    await pool.query("DELETE FROM badge WHERE id = ANY($1::numeric[])", [badgeIds.splice(0)]);
    const ids = equipmentIds.splice(0);
    await pool.query("DELETE FROM request WHERE equipment_id = ANY($1::bigint[])", [ids]);
    await pool.query("DELETE FROM equipment WHERE id = ANY($1::bigint[])", [ids]);
    await deleteUsers(pool, addresses.splice(0));
  });

  afterAll(async () => {
    await pool.end();
  });

  describe("equipment", () => {
    beforeAll(() => {
      marker = `t${randomBytes(6).toString("hex")}`;
    });

    test("사진 없는 장비를 저장하고 식별자를 10진수 문자열로 돌려준다", async () => {
      const created = await createEquipment("노트북");

      expect(created).toEqual({
        id: expect.stringMatching(/^[1-9]\d*$/),
        name: `${marker} 노트북`,
        photoId: null,
        categoryId: null,
        categoryName: null,
        suspended: false,
      });
      expect(await equipment.findById(created.id)).toEqual(created);
    });

    test("사진 식별자(UUID v7)를 저장한다", async () => {
      const photoId = newPhotoId();
      const created = await createEquipment("카메라", photoId);

      expect(created.photoId).toBe(photoId);
    });

    test("없는 장비는 null", async () => {
      expect(await equipment.findById("9223372036854775807")).toBeNull();
      expect(await equipment.update("9223372036854775807", { name: "x" })).toBeNull();
    });

    test("수정: 넣은 값만 바꾸고 수정 전 photo_id를 돌려준다", async () => {
      const first = newPhotoId();
      const created = await createEquipment("카메라", first);

      const renamed = await equipment.update(created.id, { name: "새 이름" });
      expect(renamed).toEqual({
        equipment: {
          id: created.id,
          name: "새 이름",
          photoId: first,
          categoryId: null,
          categoryName: null,
          suspended: false,
        },
        previousPhotoId: first,
      });

      const second = newPhotoId();
      const replaced = await equipment.update(created.id, { photoId: second });
      expect(replaced).toEqual({
        equipment: {
          id: created.id,
          name: "새 이름",
          photoId: second,
          categoryId: null,
          categoryName: null,
          suspended: false,
        },
        previousPhotoId: first,
      });
      expect(await equipment.findById(created.id)).toEqual(replaced?.equipment);
    });

    test("수정: 사진이 없던 장비의 수정 전 photo_id는 null", async () => {
      const created = await createEquipment("삼각대");
      const photoId = newPhotoId();

      expect(await equipment.update(created.id, { photoId })).toEqual({
        equipment: { ...created, photoId },
        previousPhotoId: null,
      });
    });

    test("수정: 동시에 두 번 교체해도 각 요청이 서로 다른 이전 photo_id를 받는다", async () => {
      const original = newPhotoId();
      const created = await createEquipment("카메라", original);
      const [a, b] = [newPhotoId(), newPhotoId()];

      const results = await Promise.all([
        equipment.update(created.id, { photoId: a }),
        equipment.update(created.id, { photoId: b }),
      ]);

      const previous = results.map((result) => result?.previousPhotoId);
      const current = (await equipment.findById(created.id))?.photoId;
      // 밀려난 것은 원래 사진과 먼저 반영된 새 사진이고, 지금 가리키는 사진은 밀려나지 않았다.
      expect(previous).toContain(original);
      expect(new Set(previous).size).toBe(2);
      expect(previous).not.toContain(current);
      expect([a, b]).toContain(current);
    });

    test("검색: 장비명에 검색어가 들어 있으면 맞고 대소문자를 구분하지 않는다", async () => {
      await createEquipment("Canon EOS");
      await createEquipment("캐논 렌즈");
      await createEquipment("삼각대");

      expect(await searchNames(`${marker} canon`)).toEqual([`${marker} Canon EOS`]);
      expect(await searchNames(`${marker} 캐논`)).toEqual([`${marker} 캐논 렌즈`]);
      expect(await searchNames(marker)).toHaveLength(3);
      expect(await searchNames(`${marker} 없는 장비`)).toEqual([]);
    });

    test("검색: % _ \\는 글자 그대로 찾는다", async () => {
      await createEquipment("100% 충전기");
      await createEquipment("100 충전기");
      await createEquipment("a_b");
      await createEquipment("axb");
      await createEquipment("c\\d");

      expect(await searchNames(`${marker} 100%`)).toEqual([`${marker} 100% 충전기`]);
      expect(await searchNames(`${marker} a_b`)).toEqual([`${marker} a_b`]);
      expect(await searchNames(`${marker} c\\d`)).toEqual([`${marker} c\\d`]);
    });

    test("검색: 최근 등록 순, 페이지로 나누고 전체 수를 돌려준다", async () => {
      const created = [];
      for (const name of ["1", "2", "3"]) {
        created.push(await createEquipment(name));
      }

      const first = await equipment.search({ q: marker, limit: 2, offset: 0 });
      const second = await equipment.search({ q: marker, limit: 2, offset: 2 });

      expect(first.total).toBe(3);
      expect(first.items.map((item) => item.id)).toEqual([created[2]?.id, created[1]?.id]);
      expect(second.total).toBe(3);
      expect(second.items.map((item) => item.id)).toEqual([created[0]?.id]);
    });

    test("검색어가 없으면 전체를 돌려준다", async () => {
      const created = await createEquipment("전체 조회");

      const all = await equipment.search({ limit: 1, offset: 0 });
      expect(all.total).toBeGreaterThanOrEqual(1);
      expect(all.items[0]?.id).toBe(created.id);
    });

    test("대여 가능 여부: 유효 배지(ISSUED·RENTED)가 있으면 불가, 없거나 RETURNED면 가능", async () => {
      const [none, issued, rented, returned, reissued] = await Promise.all(
        ["없음", "발급", "대여", "반납", "반납 뒤 재발급"].map((name) => createEquipment(name)),
      );
      await insertBadge("900000000000000001", issued?.id ?? "", "ISSUED");
      await insertBadge("900000000000000002", rented?.id ?? "", "RENTED");
      await insertBadge("900000000000000003", returned?.id ?? "", "RETURNED");
      await insertBadge("900000000000000004", reissued?.id ?? "", "RETURNED");
      await insertBadge("900000000000000005", reissued?.id ?? "", "ISSUED");

      const { items } = await equipment.search({ ...PAGE, q: marker });
      const available = new Map(items.map((item) => [item.id, item.available]));

      expect(available.get(none?.id ?? "")).toBe(true);
      expect(available.get(issued?.id ?? "")).toBe(false);
      expect(available.get(rented?.id ?? "")).toBe(false);
      expect(available.get(returned?.id ?? "")).toBe(true);
      expect(available.get(reissued?.id ?? "")).toBe(false);
    });
  });

  describe("request", () => {
    beforeAll(() => {
      marker = `t${randomBytes(6).toString("hex")}`;
    });

    test("신청을 만들면 배지가 없어 badgeStatus가 null이다(상태 = 신청)", async () => {
      const user = await createUser("신청자");
      const target = await createEquipment("노트북");

      const id = await requests.create({
        userId: user.id,
        equipmentId: target.id,
        reason: "촬영 실습",
      });

      expect(id).toMatch(/^[1-9]\d*$/);
      expect(await requests.findById(id ?? "")).toEqual({
        id,
        equipmentId: target.id,
        equipmentName: target.name,
        reason: "촬영 실습",
        requester: {
          id: user.id,
          name: "신청자",
          department: "시험 부서",
          contact: "010-0000-0000",
          walletAddress: user.walletAddress,
        },
        badgeStatus: null,
      });
    });

    test("없는 장비·없는 사용자로는 만들지 못하고 null", async () => {
      const user = await createUser();
      const target = await createEquipment("노트북");

      expect(
        await requests.create({ userId: user.id, equipmentId: "9223372036854775807", reason: "x" }),
      ).toBeNull();
      expect(
        await requests.create({ userId: randomUUID(), equipmentId: target.id, reason: "x" }),
      ).toBeNull();
      expect(await requests.findById("9223372036854775807")).toBeNull();
    });

    test("isEquipmentAvailable: 유효 배지 사본이 없을 때만 가능, 목록의 대여 가능 표시와 같다", async () => {
      const [none, issued, rented, returned, reissued] = await Promise.all(
        ["없음", "발급", "대여", "반납", "반납 뒤 재발급"].map((name) => createEquipment(name)),
      );
      await insertBadge("900000000000000011", issued?.id ?? "", "ISSUED");
      await insertBadge("900000000000000012", rented?.id ?? "", "RENTED");
      await insertBadge("900000000000000013", returned?.id ?? "", "RETURNED");
      await insertBadge("900000000000000014", reissued?.id ?? "", "RETURNED");
      await insertBadge("900000000000000015", reissued?.id ?? "", "ISSUED");

      const ids = [none, issued, rented, returned, reissued].map((item) => item?.id ?? "");
      const decided = await Promise.all(ids.map((id) => requests.isEquipmentAvailable(id)));
      expect(decided).toEqual([true, false, false, true, false]);
      expect(await requests.isEquipmentAvailable("9223372036854775807")).toBeNull();

      const listed = await equipment.search({ ...PAGE, q: marker });
      const byId = new Map(listed.items.map((item) => [item.id, item.available]));
      expect(ids.map((id) => byId.get(id))).toEqual(decided);
    });

    test("같은 사용자·장비에 진행 중인 신청이 있으면 request-in-progress, RETURNED면 다시 신청할 수 있다", async () => {
      const user = await createUser();
      const other = await createUser("다른 사용자");
      const target = await createEquipment("노트북");
      const spare = await createEquipment("카메라");
      const input = { userId: user.id, equipmentId: target.id, reason: "반복" };

      const first = (await requests.create(input)) ?? "";
      expect(first).not.toBe("");
      expect(await requests.hasRequestInProgress(user.id, target.id)).toBe(true);
      await expect(requests.create(input)).rejects.toMatchObject({ code: "request-in-progress" });

      // 다른 장비·다른 사람은 막지 않는다.
      expect(await requests.hasRequestInProgress(user.id, spare.id)).toBe(false);
      expect(await requests.hasRequestInProgress(other.id, target.id)).toBe(false);
      expect(await requests.create({ ...input, equipmentId: spare.id })).not.toBeNull();
      expect(await requests.create({ ...input, userId: other.id })).not.toBeNull();

      for (const status of ["ISSUED", "RENTED"] as const) {
        await insertBadge(first, target.id, status);
        expect(await requests.hasRequestInProgress(user.id, target.id)).toBe(true);
        await expect(requests.create(input)).rejects.toMatchObject({ code: "request-in-progress" });
      }
      // 신청별 최신 배지(식별자가 가장 큰 것)로 본다. 무작위 식별자라 최신이 되도록 지우고 넣는다.
      await pool.query("DELETE FROM badge WHERE request_id = $1", [first]);
      await insertBadge(first, target.id, "RETURNED");
      expect(await requests.hasRequestInProgress(user.id, target.id)).toBe(false);
      const again = await requests.create(input);
      expect(again).not.toBeNull();
      expect(again).not.toBe(first);
      expect((await requests.search({ ...PAGE, userId: user.id })).total).toBe(3);
    });

    test("동시에 두 건을 만들면 하나만 성공하고 나머지는 request-in-progress다", async () => {
      const user = await createUser();
      const target = await createEquipment("노트북");
      const input = { userId: user.id, equipmentId: target.id, reason: "동시" };

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () => requests.create(input)),
      );

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      for (const result of results.filter((item) => item.status === "rejected")) {
        expect(result.reason).toMatchObject({ code: "request-in-progress" });
      }
      expect((await requests.search({ ...PAGE, userId: user.id })).total).toBe(1);
    });

    test("목록: 사용자로 좁히고, 배지 사본으로 상태를 계산해 거른다", async () => {
      const alice = await createUser("앨리스");
      const bob = await createUser("밥");
      // 사람당 같은 장비에 진행 중 신청은 1건이라 상태마다 장비를 따로 둔다.
      const targets = await Promise.all(
        ["카메라 1", "카메라 2", "카메라 3", "카메라 4"].map((name) => createEquipment(name)),
      );
      const equipmentOf = (index: number) => targets[index]?.id ?? "";
      const create = async (userId: string, reason: string, index: number) =>
        (await requests.create({ userId, equipmentId: equipmentOf(index), reason })) ?? "";

      const waiting = await create(alice.id, "신청", 0);
      const issued = await create(alice.id, "발급", 1);
      const rented = await create(alice.id, "대여", 2);
      const returned = await create(alice.id, "반납", 3);
      const other = await create(bob.id, "다른 사용자", 0);
      await insertBadge(issued, equipmentOf(1), "ISSUED");
      await insertBadge(rented, equipmentOf(2), "RENTED");
      await insertBadge(returned, equipmentOf(3), "RETURNED");

      const mine = await requests.search({ ...PAGE, userId: alice.id });
      expect(mine.total).toBe(4);
      // 최근 신청이 먼저다.
      expect(mine.items.map((item) => [item.id, item.badgeStatus])).toEqual([
        [returned, "RETURNED"],
        [rented, "RENTED"],
        [issued, "ISSUED"],
        [waiting, null],
      ]);
      expect(mine.items.every((item) => item.requester.id === alice.id)).toBe(true);

      const ids = async (badgeStatus: BadgeStatusCode | null) => {
        const result = await requests.search({ ...PAGE, userId: alice.id, badgeStatus });
        expect(result.total).toBe(result.items.length);
        return result.items.map((item) => item.id);
      };
      expect(await ids(null)).toEqual([waiting]);
      expect(await ids("ISSUED")).toEqual([issued]);
      expect(await ids("RENTED")).toEqual([rented]);
      expect(await ids("RETURNED")).toEqual([returned]);

      expect((await requests.search({ ...PAGE, userId: bob.id })).items.map((i) => i.id)).toEqual([
        other,
      ]);
    });

    test("목록: 부서로 거르고 사용자·상태 거름, 페이지·전체 수와 함께 쓴다", async () => {
      // 다른 데이터와 겹치지 않게 부서 이름에 표시를 넣는다.
      const research = `${marker} 연구팀`;
      const dev = `${marker} 개발팀`;
      const alice = await createUser("앨리스", research);
      const bob = await createUser("밥", research);
      const carol = await createUser("캐럴", dev);
      const target = await createEquipment("카메라");
      const second = await createEquipment("노트북");
      const create = async (userId: string, reason: string, equipmentId = target.id) =>
        (await requests.create({ userId, equipmentId, reason })) ?? "";

      const a1 = await create(alice.id, "a1");
      const b1 = await create(bob.id, "b1");
      const c1 = await create(carol.id, "c1");
      // 앨리스의 a1이 진행 중이라 a2는 다른 장비로 신청한다.
      const a2 = await create(alice.id, "a2", second.id);
      await insertBadge(a1, target.id, "RENTED");
      await insertBadge(c1, target.id, "RENTED");

      const inResearch = await searchRequests({ department: research });
      expect(idsOf(inResearch)).toEqual([a2, b1, a1]);
      expect(inResearch.total).toBe(3);
      expect(inResearch.items.every((item) => item.requester.department === research)).toBe(true);
      expect(idsOf(await searchRequests({ department: dev }))).toEqual([c1]);

      // 상태 거름과 함께: 목록과 count 모두에 조건이 들어간다.
      const rented = await searchRequests({ department: research, badgeStatus: "RENTED" });
      expect([idsOf(rented), rented.total]).toEqual([[a1], 1]);
      const waiting = await searchRequests({ department: research, badgeStatus: null });
      expect([idsOf(waiting), waiting.total]).toEqual([[a2, b1], 2]);

      // 사용자 거름과 함께: 둘 다 맞아야 한다.
      expect(idsOf(await searchRequests({ department: research, userId: alice.id }))).toEqual([
        a2,
        a1,
      ]);
      const mismatch = await searchRequests({ department: dev, userId: alice.id });
      expect([idsOf(mismatch), mismatch.total]).toEqual([[], 0]);

      // 페이지: count는 거른 결과 전체 수다.
      const page2 = await searchRequests({ department: research }, { limit: 2, offset: 2 });
      expect([idsOf(page2), page2.total]).toEqual([[a1], 3]);
    });

    test("목록: 부서는 정확히 같은 값만 맞고(LIKE 아님) 없는 부서는 빈 목록이다", async () => {
      const department = `${marker} 100%_팀'"\\`;
      const user = await createUser("특수 문자", department);
      const target = await createEquipment("노트북");
      const id = await requests.create({ userId: user.id, equipmentId: target.id, reason: "x" });

      const found = await requests.search({ ...PAGE, department });
      expect([found.items.map((item) => item.id), found.total]).toEqual([[id], 1]);
      for (const other of [
        `${marker} 100`,
        `${marker} 100%`,
        `${marker} 1__%_팀'"\\`,
        `${marker} 100%_팀'"`,
        ` ${department}`,
        `${department} `,
        `${marker} 없는 부서`,
      ]) {
        const result = await requests.search({ ...PAGE, department: other });
        expect([result.items, result.total]).toEqual([[], 0]);
      }
      // 부서 없이 사용자만 주면 그대로 보인다(부서 조건은 선택이다).
      expect((await requests.search({ ...PAGE, userId: user.id })).total).toBe(1);
    });

    test("목록: 사용자를 지정하지 않으면 전체(관리자)이고 페이지로 나눈다", async () => {
      const alice = await createUser("앨리스");
      const bob = await createUser("밥");
      const target = await createEquipment("카메라");
      const a = await requests.create({ userId: alice.id, equipmentId: target.id, reason: "a" });
      const b = await requests.create({ userId: bob.id, equipmentId: target.id, reason: "b" });

      const first = await requests.search({ limit: 1, offset: 0 });
      const second = await requests.search({ limit: 1, offset: 1 });

      expect(first.total).toBeGreaterThanOrEqual(2);
      expect(first.items.map((item) => item.id)).toEqual([b]);
      expect(second.items.map((item) => item.id)).toEqual([a]);
    });
  });
});
