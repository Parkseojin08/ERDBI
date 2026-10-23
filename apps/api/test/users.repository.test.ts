// users·user_session 테이블 SQL을 실제 PostgreSQL에서 확인한다
// (백엔드 API 설계 4.1 회전, DB 테이블 목록 3.1, 마이그레이션 0006, 2026-10-23 결정: 여러 기기 동시 로그인).
// 실행 전 npm run db:migrate로 0006까지 적용한다. 만든 행은 각 시험 뒤에 지운다.
import type { LowercaseAddress } from "@erbdi/shared";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { UserSessionsRepository } from "../src/users/user-sessions.repository.ts";
import { type NewUserSession, UsersRepository } from "../src/users/users.repository.ts";
import { deleteUsers, loadTestConfig, newSession, randomAddress, sessionRows } from "./support.ts";

function rowOf(session: NewUserSession) {
  return {
    id: session.sessionId,
    hash: session.hash,
    expiresAt: session.expiresAt,
    absoluteExpiresAt: session.absoluteExpiresAt,
  };
}

describe("UsersRepository·UserSessionsRepository (PostgreSQL)", () => {
  let pool: Pool;
  let repository: UsersRepository;
  let sessions: UserSessionsRepository;
  const created: LowercaseAddress[] = [];

  async function createUser(session: NewUserSession = newSession()): Promise<LowercaseAddress> {
    const walletAddress = randomAddress();
    created.push(walletAddress);
    const user = await repository.create(
      { name: "시험 사용자", department: "시험 부서", contact: "010-0000-0000", walletAddress },
      session,
    );
    expect(user).not.toBeNull();
    return walletAddress;
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: loadTestConfig().databaseUrl });
    repository = new UsersRepository(pool);
    sessions = new UserSessionsRepository(pool);
  });

  afterEach(async () => {
    await deleteUsers(pool, created.splice(0));
  });

  afterAll(async () => {
    await pool.end();
  });

  test("가입은 사용자 행과 첫 세션 행을 함께 만든다", async () => {
    const session = newSession();
    const walletAddress = await createUser(session);

    const user = await repository.findByWalletAddress(walletAddress);
    expect(user).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      name: "시험 사용자",
      department: "시험 부서",
      contact: "010-0000-0000",
      walletAddress,
      isUser: true,
    });
    expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(session)]);
  });

  test("없는 지갑 주소는 null", async () => {
    expect(await repository.findByWalletAddress(randomAddress())).toBeNull();
  });

  test("같은 지갑 주소로 다시 가입하면 null이고 기존 행·세션은 그대로다(세션도 만들지 않는다)", async () => {
    const session = newSession();
    const walletAddress = await createUser(session);
    const duplicate = newSession();

    const second = await repository.create(
      { name: "다른 이름", department: "다른 부서", contact: "02-123-4567", walletAddress },
      duplicate,
    );
    expect(second).toBeNull();
    expect((await repository.findByWalletAddress(walletAddress))?.name).toBe("시험 사용자");
    expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(session)]);
    const { rowCount } = await pool.query("SELECT 1 FROM user_session WHERE id = $1", [
      duplicate.sessionId,
    ]);
    expect(rowCount).toBe(0);
  });

  test("로그인은 세션을 하나 더 만들고 앞 세션은 그대로 둔다(여러 기기)", async () => {
    const first = newSession();
    const walletAddress = await createUser(first);
    const second = newSession();

    expect(await repository.startSession(walletAddress, second)).toBe(true);
    expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(first), rowOf(second)]);

    // 사용자가 없으면 세션을 만들지 않는다.
    const orphan = newSession();
    expect(await repository.startSession(randomAddress(), orphan)).toBe(false);
    const { rowCount } = await pool.query("SELECT 1 FROM user_session WHERE id = $1", [
      orphan.sessionId,
    ]);
    expect(rowCount).toBe(0);
  });

  test("로그인하면 그 사용자의 만료된 세션(유휴·절대)을 지운다", async () => {
    const live = newSession();
    const walletAddress = await createUser(live);
    const idle = newSession(-1000);
    const absolute = newSession(-2000, -1000);
    await repository.startSession(walletAddress, idle);
    await repository.startSession(walletAddress, absolute);
    // 둘 다 다음 로그인 때 지워진다(바로 앞 로그인이 만든 행은 그 문장에서 지우지 않는다).
    expect((await sessionRows(pool, walletAddress)).length).toBeGreaterThanOrEqual(2);

    // 다른 사용자의 만료 세션은 이 로그인과 관계없다.
    const other = await createUser(newSession(-1000));

    const next = newSession();
    await repository.startSession(walletAddress, next);
    expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(live), rowOf(next)]);
    expect(await sessionRows(pool, other)).toHaveLength(1);
  });

  describe("회전 (user_session, UPDATE … WHERE)", () => {
    test("맞는 해시·만료 전이면 1건, 같은 해시 재사용은 0건", async () => {
      const first = newSession();
      const walletAddress = await createUser(first);
      const next = { hash: newSession().hash, expiresAt: new Date(Date.now() + 90_000) };

      expect(await sessions.rotate(first.sessionId, first.hash, next)).toBe(true);
      expect(await sessionRows(pool, walletAddress)).toEqual([
        { ...rowOf(first), hash: next.hash, expiresAt: next.expiresAt },
      ]);

      // 이전 refresh를 다시 쓰면 바뀌지 않는다.
      expect(await sessions.rotate(first.sessionId, first.hash, newSession())).toBe(false);
      expect((await sessionRows(pool, walletAddress))[0]?.hash).toBe(next.hash);
    });

    test("회전하면 last_used_at이 바뀌고 created_at·절대 만료는 그대로다", async () => {
      const first = newSession();
      await createUser(first);
      const select = () =>
        pool.query<{ created: Date; used: Date; absolute: Date }>(
          `SELECT created_at AS created, last_used_at AS used, absolute_expires_at AS absolute
           FROM user_session WHERE id = $1`,
          [first.sessionId],
        );
      const before = (await select()).rows[0];
      expect(await sessions.rotate(first.sessionId, first.hash, newSession())).toBe(true);
      const after = (await select()).rows[0];
      expect(after?.created).toEqual(before?.created);
      expect(after?.used.getTime()).toBeGreaterThan(before?.used.getTime() ?? 0);
      expect(after?.absolute).toEqual(first.absoluteExpiresAt);
    });

    test("유휴 만료가 지난 세션은 0건", async () => {
      const expired = newSession(-1000);
      await createUser(expired);
      expect(await sessions.rotate(expired.sessionId, expired.hash, newSession())).toBe(false);
    });

    test("절대 만료가 지난 세션은 0건", async () => {
      const session = newSession(-2000, -1000);
      await createUser(session);
      expect(await sessions.rotate(session.sessionId, session.hash, newSession(-2000))).toBe(false);
    });

    test("새 유휴 만료가 절대 만료를 넘으면 DB가 거부한다(CHECK)", async () => {
      const session = newSession(60_000, 120_000);
      await createUser(session);
      await expect(
        sessions.rotate(session.sessionId, session.hash, {
          hash: newSession().hash,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        }),
      ).rejects.toMatchObject({ code: "23514" });
    });

    test("다른 세션의 해시로는 0건", async () => {
      const mine = newSession();
      const walletAddress = await createUser(mine);
      const other = newSession();
      await createUser(other);

      expect(await sessions.rotate(mine.sessionId, other.hash, newSession())).toBe(false);
      expect((await sessionRows(pool, walletAddress))[0]?.hash).toBe(mine.hash);
    });

    test("한 세션을 회전해도 같은 사용자의 다른 세션은 그대로 회전된다", async () => {
      const browserA = newSession();
      const walletAddress = await createUser(browserA);
      const browserB = newSession();
      await repository.startSession(walletAddress, browserB);

      const next = newSession();
      expect(await sessions.rotate(browserA.sessionId, browserA.hash, next)).toBe(true);
      expect(await sessions.rotate(browserB.sessionId, browserB.hash, newSession())).toBe(true);
      expect(await sessions.rotate(browserA.sessionId, next.hash, newSession())).toBe(true);
    });
  });

  describe("세션 찾기·지우기", () => {
    test("세션 식별자와 주인의 지갑 주소가 맞을 때만 절대 만료를 돌려준다", async () => {
      const session = newSession();
      const walletAddress = await createUser(session);

      expect(await sessions.find(session.sessionId, walletAddress)).toEqual({
        absoluteExpiresAt: session.absoluteExpiresAt,
      });
      expect(await sessions.find(session.sessionId, randomAddress())).toBeNull();
      expect(await sessions.find(newSession().sessionId, walletAddress)).toBeNull();
    });

    test("지우기는 그 세션만 지우고, 지운 세션은 회전하지 않는다", async () => {
      const browserA = newSession();
      const walletAddress = await createUser(browserA);
      const browserB = newSession();
      await repository.startSession(walletAddress, browserB);

      // 주인이 다른 지갑 주소로는 지워지지 않는다.
      await sessions.delete(browserA.sessionId, randomAddress());
      expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(browserA), rowOf(browserB)]);

      await sessions.delete(browserA.sessionId, walletAddress);
      expect(await sessionRows(pool, walletAddress)).toEqual([rowOf(browserB)]);
      expect(await sessions.rotate(browserA.sessionId, browserA.hash, newSession())).toBe(false);
      expect(await sessions.find(browserA.sessionId, walletAddress)).toBeNull();
      // 없는 세션을 지워도 오류가 아니다.
      await sessions.delete(browserA.sessionId, walletAddress);
    });
  });
});
