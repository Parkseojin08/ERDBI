// users 테이블 SQL을 실제 PostgreSQL에서 확인한다(백엔드 API 설계 4.1 회전, DB 테이블 목록 3.1).
import { createHash, randomUUID } from "node:crypto";
import type { LowercaseAddress } from "@erbdi/shared";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { type StoredRefreshToken, UsersRepository } from "../src/users/users.repository.ts";
import { deleteUsers, loadTestConfig, randomAddress } from "./support.ts";

function refreshToken(expiresInMs = 60_000): StoredRefreshToken {
  return {
    hash: createHash("sha256").update(randomUUID()).digest("hex"),
    expiresAt: new Date(Date.now() + expiresInMs),
  };
}

describe("UsersRepository (PostgreSQL)", () => {
  let pool: Pool;
  let repository: UsersRepository;
  const created: LowercaseAddress[] = [];

  async function createUser(refresh = refreshToken()): Promise<LowercaseAddress> {
    const walletAddress = randomAddress();
    created.push(walletAddress);
    const user = await repository.create(
      { name: "시험 사용자", department: "시험 부서", contact: "010-0000-0000", walletAddress },
      refresh,
    );
    expect(user).not.toBeNull();
    return walletAddress;
  }

  async function storedRefresh(walletAddress: string) {
    const { rows } = await pool.query<{ hash: string | null; expires: Date | null }>(
      `SELECT refresh_token_hash AS hash, refresh_expires_at AS expires
       FROM users WHERE wallet_address = $1`,
      [walletAddress],
    );
    return rows[0];
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: loadTestConfig().databaseUrl });
    repository = new UsersRepository(pool);
  });

  afterEach(async () => {
    await deleteUsers(pool, created.splice(0));
  });

  afterAll(async () => {
    await pool.end();
  });

  test("가입한 사용자를 지갑 주소로 찾는다", async () => {
    const refresh = refreshToken();
    const walletAddress = await createUser(refresh);

    const user = await repository.findByWalletAddress(walletAddress);
    expect(user).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      name: "시험 사용자",
      department: "시험 부서",
      contact: "010-0000-0000",
      walletAddress,
      isUser: true,
    });
    expect(await storedRefresh(walletAddress)).toEqual({
      hash: refresh.hash,
      expires: refresh.expiresAt,
    });
  });

  test("없는 지갑 주소는 null", async () => {
    expect(await repository.findByWalletAddress(randomAddress())).toBeNull();
  });

  test("같은 지갑 주소로 다시 가입하면 null이고 기존 행은 그대로다", async () => {
    const refresh = refreshToken();
    const walletAddress = await createUser(refresh);

    const second = await repository.create(
      { name: "다른 이름", department: "다른 부서", contact: "다른 연락처", walletAddress },
      refreshToken(),
    );
    expect(second).toBeNull();
    expect((await repository.findByWalletAddress(walletAddress))?.name).toBe("시험 사용자");
    expect((await storedRefresh(walletAddress))?.hash).toBe(refresh.hash);
  });

  test("로그인은 refresh token을 덮어쓴다", async () => {
    const walletAddress = await createUser();
    const next = refreshToken();

    expect(await repository.setRefreshToken(walletAddress, next)).toBe(true);
    expect(await storedRefresh(walletAddress)).toEqual({
      hash: next.hash,
      expires: next.expiresAt,
    });
    expect(await repository.setRefreshToken(randomAddress(), next)).toBe(false);
  });

  test("회전: 맞는 해시·만료 전이면 1건, 같은 해시 재사용은 0건", async () => {
    const first = refreshToken();
    const walletAddress = await createUser(first);
    const second = refreshToken();

    expect(await repository.rotateRefreshToken(walletAddress, first.hash, second)).toBe(true);
    expect((await storedRefresh(walletAddress))?.hash).toBe(second.hash);

    // 이전 refresh를 다시 쓰면 바뀌지 않는다.
    expect(await repository.rotateRefreshToken(walletAddress, first.hash, refreshToken())).toBe(
      false,
    );
    expect((await storedRefresh(walletAddress))?.hash).toBe(second.hash);
  });

  test("회전: 만료된 refresh는 0건", async () => {
    const expired = refreshToken(-1000);
    const walletAddress = await createUser(expired);

    expect(await repository.rotateRefreshToken(walletAddress, expired.hash, refreshToken())).toBe(
      false,
    );
  });

  test("회전: 다른 사용자의 해시로는 0건", async () => {
    const mine = refreshToken();
    const walletAddress = await createUser(mine);
    const other = refreshToken();
    await createUser(other);

    expect(await repository.rotateRefreshToken(walletAddress, other.hash, refreshToken())).toBe(
      false,
    );
    expect((await storedRefresh(walletAddress))?.hash).toBe(mine.hash);
  });

  test("해시를 비우면 회전은 0건이고 해시·만료가 함께 NULL이다", async () => {
    const refresh = refreshToken();
    const walletAddress = await createUser(refresh);

    await repository.clearRefreshToken(walletAddress);
    expect(await storedRefresh(walletAddress)).toEqual({ hash: null, expires: null });
    expect(await repository.rotateRefreshToken(walletAddress, refresh.hash, refreshToken())).toBe(
      false,
    );
  });
});
