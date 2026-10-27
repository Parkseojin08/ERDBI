// 회원 탈퇴·복구, 사용자 목록, 장비 분류, 장비 분류 지정 SQL을 실제 PostgreSQL에서 확인한다
// (DB 테이블 목록 3.1·3.2·3.8, 마이그레이션 0004, 2026-10-22 사용자 결정).
// 장비 목록의 분류 거름 SQL도 여기서 확인한다(노드 없이 돈다).
// 실행 전 npm run db:migrate로 0006까지 적용한다(탈퇴·복구는 0006 user_session을 쓴다). 만든 행은 각 시험 뒤에 지운다.
import { randomBytes } from "node:crypto";
import type { LowercaseAddress } from "@erbdi/shared";
import { DatabaseError, Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { ProblemException } from "../src/common/problem/problem.ts";
import { EquipmentRepository } from "../src/equipment/equipment.repository.ts";
import {
  type EquipmentCategory,
  EquipmentCategoryRepository,
} from "../src/equipment-categories/equipment-category.repository.ts";
import { UserSessionsRepository } from "../src/users/user-sessions.repository.ts";
import { type NewUserSession, UsersRepository } from "../src/users/users.repository.ts";
import { deleteUsers, loadTestConfig, newSession, randomAddress, sessionRows } from "./support.ts";

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("오류가 나지 않았다");
}

describe("탈퇴·사용자 목록·장비 분류 (PostgreSQL)", () => {
  let pool: Pool;
  let users: UsersRepository;
  let sessions: UserSessionsRepository;
  let categories: EquipmentCategoryRepository;
  let equipment: EquipmentRepository;
  const addresses: LowercaseAddress[] = [];
  const equipmentIds: string[] = [];
  const categoryIds: string[] = [];
  /** 다른 데이터와 겹치지 않게 이름에 넣는 표시(ASCII만 써서 정렬 규칙 차이를 피한다) */
  let marker: string;

  async function createUser(name = `${marker} user`, refresh: NewUserSession = newSession()) {
    const walletAddress = randomAddress();
    addresses.push(walletAddress);
    const user = await users.create(
      { name, department: "시험 부서", contact: "010-0000-0000", walletAddress },
      refresh,
    );
    if (user === null) {
      throw new Error("시험 사용자를 만들지 못했다");
    }
    return user;
  }

  async function storedRow(walletAddress: string) {
    const { rows } = await pool.query<{ isUser: boolean }>(
      `SELECT is_user AS "isUser" FROM users WHERE wallet_address = $1`,
      [walletAddress],
    );
    return { isUser: rows[0]?.isUser, sessions: await sessionRows(pool, walletAddress) };
  }

  async function createCategory(name: string): Promise<EquipmentCategory> {
    const result = await categories.create(`${marker} ${name}`);
    if (result.kind !== "ok") {
      throw new Error(`시험 분류를 만들지 못했다: ${result.kind}`);
    }
    categoryIds.push(result.category.id);
    return result.category;
  }

  async function createEquipment(name: string, categoryId: string | null = null) {
    const created = await equipment.create({
      name: `${marker} ${name}`,
      photoId: null,
      categoryId,
    });
    equipmentIds.push(created.id);
    return created;
  }

  /** 지금 DB에 없는 분류 식별자 */
  async function missingCategoryId(): Promise<string> {
    const category = await createCategory(`gone ${randomBytes(3).toString("hex")}`);
    expect(await categories.delete(category.id)).toEqual({ kind: "ok" });
    return category.id;
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: loadTestConfig().databaseUrl });
    users = new UsersRepository(pool);
    sessions = new UserSessionsRepository(pool);
    categories = new EquipmentCategoryRepository(pool);
    equipment = new EquipmentRepository(pool);
    marker = `t${randomBytes(6).toString("hex")}`;
  });

  afterEach(async () => {
    await pool.query("DELETE FROM equipment WHERE id = ANY($1::bigint[])", [
      equipmentIds.splice(0),
    ]);
    await pool.query("DELETE FROM equipment_category WHERE id = ANY($1::bigint[])", [
      categoryIds.splice(0),
    ]);
    await deleteUsers(pool, addresses.splice(0));
  });

  afterAll(async () => {
    await pool.end();
  });

  describe("회원 탈퇴와 복구", () => {
    test("탈퇴는 is_user를 FALSE로 두고 그 사용자의 세션을 모두 지운다", async () => {
      const user = await createUser();
      await users.startSession(user.walletAddress, newSession());
      const other = await createUser();

      expect(await users.withdraw(user.walletAddress)).toBe(true);
      expect(await storedRow(user.walletAddress)).toEqual({ isUser: false, sessions: [] });
      // 다른 사용자의 세션은 그대로다.
      expect(await sessionRows(pool, other.walletAddress)).toHaveLength(1);
      expect((await users.findByWalletAddress(user.walletAddress))?.isUser).toBe(false);
      // 이미 탈퇴한 계정은 다시 바뀌지 않는다.
      expect(await users.withdraw(user.walletAddress)).toBe(false);
      expect(await users.withdraw(randomAddress())).toBe(false);
    });

    test("탈퇴 뒤에는 예전 refresh로 회전할 수 없다", async () => {
      const refresh = newSession();
      const user = await createUser(undefined, refresh);

      await users.withdraw(user.walletAddress);
      expect(await sessions.find(refresh.sessionId, user.walletAddress)).toBeNull();
      expect(await sessions.rotate(refresh.sessionId, refresh.hash, newSession())).toBe(false);
    });

    test("같은 지갑으로 다시 로그인하면 is_user가 TRUE로 돌아오고 새 세션이 만들어진다", async () => {
      const user = await createUser();
      await users.withdraw(user.walletAddress);
      const next = newSession();

      expect(await users.startSession(user.walletAddress, next)).toBe(true);
      expect(await storedRow(user.walletAddress)).toEqual({
        isUser: true,
        sessions: [
          {
            id: next.sessionId,
            hash: next.hash,
            expiresAt: next.expiresAt,
            absoluteExpiresAt: next.absoluteExpiresAt,
          },
        ],
      });
      const restored = await users.findByWalletAddress(user.walletAddress);
      expect(restored).toMatchObject({ id: user.id, name: user.name, isUser: true });
    });
  });

  describe("사용자 목록", () => {
    test("이름 오름차순, 같은 이름은 id 오름차순이고 탈퇴 계정은 빠진다", async () => {
      const bravo = await createUser(`${marker} bravo`);
      const alphaFirst = await createUser(`${marker} alpha`);
      const alphaSecond = await createUser(`${marker} alpha`);
      const withdrawn = await createUser(`${marker} aaa`);
      await users.withdraw(withdrawn.walletAddress);

      const { total } = await users.listRegistered({ limit: 1, offset: 0 });
      const page = await users.listRegistered({ limit: Math.max(total, 1), offset: 0 });
      expect(page.total).toBe(total);
      expect(page.items).toHaveLength(total);
      const { rows } = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM users WHERE is_user = TRUE",
      );
      expect(total).toBe(rows[0]?.count);

      const mine = page.items.filter((item) => item.name.startsWith(marker));
      const alphaIds = [alphaFirst.id, alphaSecond.id].toSorted();
      expect(mine.map((item) => item.id)).toEqual([...alphaIds, bravo.id]);
      expect(mine.map((item) => item.name)).toEqual([
        `${marker} alpha`,
        `${marker} alpha`,
        `${marker} bravo`,
      ]);
      // 연락처는 주지 않는다.
      expect(Object.keys(mine[0] ?? {}).toSorted()).toEqual(["department", "id", "name"]);
    });

    test("복구한 계정은 다시 목록에 나온다", async () => {
      const user = await createUser(`${marker} back`);
      await users.withdraw(user.walletAddress);
      await users.startSession(user.walletAddress, newSession());

      const { total } = await users.listRegistered({ limit: 1, offset: 0 });
      const page = await users.listRegistered({ limit: Math.max(total, 1), offset: 0 });
      expect(page.items.map((item) => item.id)).toContain(user.id);
    });
  });

  describe("장비 분류", () => {
    test("만들기·목록·조회·이름 변경·삭제", async () => {
      const camera = await createCategory("camera");
      expect(camera.name).toBe(`${marker} camera`);

      expect(await categories.findById(camera.id)).toEqual(camera);
      expect(await categories.list()).toContainEqual(camera);

      const renamed = await categories.update(camera.id, `${marker} lens`);
      expect(renamed).toEqual({ kind: "ok", category: { id: camera.id, name: `${marker} lens` } });

      expect(await categories.delete(camera.id)).toEqual({ kind: "ok" });
      expect(await categories.findById(camera.id)).toBeNull();
      expect(await categories.delete(camera.id)).toEqual({ kind: "not-found" });
      expect(await categories.update(camera.id, `${marker} other`)).toEqual({ kind: "not-found" });
    });

    test("같은 이름은 만들기·이름 변경 모두 name-taken이다", async () => {
      const first = await createCategory("dup");
      const second = await createCategory("other");

      expect(await categories.create(`${marker} dup`)).toEqual({ kind: "name-taken" });
      expect(await categories.update(second.id, first.name)).toEqual({ kind: "name-taken" });
    });

    test("장비가 쓰는 분류는 지울 수 없다(23001/23503 → in-use)", async () => {
      const category = await createCategory("in use");
      await createEquipment("camera", category.id);

      // DB가 직접 거부하는 코드: ON DELETE RESTRICT면 restrict_violation(23001)이다.
      const raw = await caught(
        pool.query("DELETE FROM equipment_category WHERE id = $1", [category.id]),
      );
      if (!(raw instanceof DatabaseError)) {
        throw new Error("DatabaseError가 아니다", { cause: raw });
      }
      expect(["23001", "23503"]).toContain(raw.code);

      expect(await categories.delete(category.id)).toEqual({ kind: "in-use" });
      expect(await categories.findById(category.id)).toEqual(category);
    });
  });

  describe("장비의 분류 지정", () => {
    test("등록 때 지정하면 분류 식별자·이름이 함께 온다. 넣지 않으면 미분류다", async () => {
      const category = await createCategory("camera");

      const classified = await createEquipment("A", category.id);
      expect(classified).toMatchObject({ categoryId: category.id, categoryName: category.name });
      expect(await equipment.findById(classified.id)).toEqual(classified);

      const plain = await createEquipment("B");
      expect(plain).toMatchObject({ categoryId: null, categoryName: null });
    });

    test("수정: 지정·유지·다른 분류로 변경·해제", async () => {
      const first = await createCategory("first");
      const second = await createCategory("second");
      const item = await createEquipment("item");

      const assigned = await equipment.update(item.id, { categoryId: first.id });
      expect(assigned?.equipment).toMatchObject({ categoryId: first.id, categoryName: first.name });

      // categoryId를 넣지 않으면 그대로 둔다.
      const kept = await equipment.update(item.id, { name: `${marker} renamed` });
      expect(kept?.equipment).toMatchObject({
        name: `${marker} renamed`,
        categoryId: first.id,
        categoryName: first.name,
      });

      const moved = await equipment.update(item.id, { categoryId: second.id });
      expect(moved?.equipment).toMatchObject({ categoryId: second.id, categoryName: second.name });

      // null이면 미분류로 바꾼다.
      const cleared = await equipment.update(item.id, { categoryId: null });
      expect(cleared?.equipment).toMatchObject({ categoryId: null, categoryName: null });
      expect((await equipment.findById(item.id))?.categoryId).toBeNull();
    });

    test("없는 분류를 지정하면(외래 키 위반) validation-failed(categoryId)이고 행은 그대로다", async () => {
      const category = await createCategory("keep");
      const item = await createEquipment("item", category.id);
      const missing = await missingCategoryId();

      for (const error of [
        await caught(equipment.update(item.id, { categoryId: missing })),
        await caught(
          equipment.create({ name: `${marker} new`, photoId: null, categoryId: missing }),
        ),
      ]) {
        if (!(error instanceof ProblemException)) {
          throw new Error("ProblemException이 아니다", { cause: error });
        }
        expect(error.code).toBe("validation-failed");
        expect(error.errors).toEqual([{ field: "categoryId", message: "없는 장비 분류다" }]);
      }
      expect((await equipment.findById(item.id))?.categoryId).toBe(category.id);
    });

    test("없는 장비를 수정하면 null이다", async () => {
      expect(await equipment.update("999999999999", { categoryId: null })).toBeNull();
    });
  });

  describe("장비 목록의 분류 거름 (2026-10-23 사용자 요청)", () => {
    const PAGE = { limit: 50, offset: 0 };

    /** 이 시험이 만든 장비만 보도록 검색어(marker)를 함께 건다 */
    async function names(categoryId?: string | null, q = marker): Promise<string[]> {
      const result = await equipment.search({
        ...PAGE,
        q,
        ...(categoryId === undefined ? {} : { categoryId }),
      });
      expect(result.total).toBe(result.items.length);
      return result.items.map((item) => item.name);
    }

    test("분류 식별자면 그 분류만, null이면 미분류만, 없으면 전체다", async () => {
      const camera = await createCategory("camera");
      const laptop = await createCategory("laptop");
      await createEquipment("canon", camera.id);
      await createEquipment("sony", camera.id);
      await createEquipment("thinkpad", laptop.id);
      await createEquipment("tripod");

      expect(await names(camera.id)).toEqual([`${marker} sony`, `${marker} canon`]);
      expect(await names(laptop.id)).toEqual([`${marker} thinkpad`]);
      expect(await names(null)).toEqual([`${marker} tripod`]);
      expect(await names()).toHaveLength(4);

      const items = (await equipment.search({ ...PAGE, q: marker, categoryId: camera.id })).items;
      expect(items.every((item) => item.categoryName === camera.name && item.available)).toBe(true);
    });

    test("없는 분류 식별자는 빈 목록이다", async () => {
      await createEquipment("orphan");
      const missing = await missingCategoryId();
      expect(await equipment.search({ ...PAGE, categoryId: missing })).toEqual({
        items: [],
        total: 0,
      });
    });

    test("검색어·페이지와 함께 쓰고 total은 거른 수다", async () => {
      const camera = await createCategory("camera");
      await createEquipment("canon a", camera.id);
      await createEquipment("canon b", camera.id);
      await createEquipment("canon c");

      expect(await names(camera.id, `${marker} canon`)).toEqual([
        `${marker} canon b`,
        `${marker} canon a`,
      ]);
      expect(await names(null, `${marker} canon`)).toEqual([`${marker} canon c`]);
      expect(await names(camera.id, `${marker} nothing`)).toEqual([]);

      const second = await equipment.search({
        q: marker,
        categoryId: camera.id,
        limit: 1,
        offset: 1,
      });
      expect(second.total).toBe(2);
      expect(second.items.map((item) => item.name)).toEqual([`${marker} canon a`]);
    });

    test("분류를 해제하면 미분류 거름에 들어온다", async () => {
      const camera = await createCategory("camera");
      const item = await createEquipment("moved", camera.id);
      expect(await names(null)).toEqual([]);

      await equipment.update(item.id, { categoryId: null });
      expect(await names(null)).toEqual([`${marker} moved`]);
      expect(await names(camera.id)).toEqual([]);
    });
  });
});
