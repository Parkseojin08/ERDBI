// 장비 상세·배지 이력 경로(7.4·7.5·7.7절). 대여자에게는 대여 가능·불가만 보인다.
import type { LowercaseAddress } from "@erbdi/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

interface Member {
  readonly wallet: TestWallet;
  readonly access: string;
}

describe("장비 상세·배지 이력 경로", () => {
  let ctx: TestApp;
  let admin: Member;
  let renter: Member;
  let other: Member;
  let equipmentId: string;

  async function signIn(name: string): Promise<Member> {
    const wallet = createTestWallet();
    await ctx.users.create(
      {
        name,
        department: `${name} 부서`,
        contact: "010-2222-3333",
        walletAddress: wallet.address,
      },
      testSession(),
    );
    return { wallet, access: (await login(ctx, wallet)).access };
  }

  const get = (path: string, access?: string) => {
    const pending = request(ctx.server).get(path);
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  /** 장비에 반영 대기 발급 로그 1건을 건다 */
  const issuedTo = (renterAddress: LowercaseAddress) => {
    ctx.chain.latestBlock = 9n;
    ctx.chain.presetLogs = [
      {
        txHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
        logIndex: 2,
        blockNumber: 9,
        kind: "issued",
        badgeId: "51",
        requestId: "5",
        equipmentId,
        renter: renterAddress,
      },
    ];
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await signIn("관리자");
    renter = await signIn("대여자");
    other = await signIn("다른 대여자");
    ctx.chain.admins.add(admin.wallet.address);
    equipmentId = (await ctx.equipment.create({ name: "노트북", photoId: null })).id;
  });

  beforeEach(() => {
    ctx.chain.admins.add(admin.wallet.address);
    ctx.chain.unavailable = false;
    ctx.chain.badges.clear();
    ctx.badges.badges.clear();
    ctx.badges.events.length = 0;
    ctx.badges.syncState = null;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("장비 상세 (GET /equipment/{id})", () => {
    test("대여자에게는 대여 가능·불가만 보이고 holder 필드 자체가 없다", async () => {
      const response = await get(`/api/equipment/${equipmentId}`, renter.access).expect(200);
      expect(response.body).toEqual({
        id: equipmentId,
        name: "노트북",
        hasPhoto: false,
        categoryId: null,
        categoryName: null,
        available: true,
        pending: false,
      });
      expect(response.body).not.toHaveProperty("holder");
    });

    test("관리자는 유효 대여권이 없으면 holder null을 본다", async () => {
      const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(response.body).toMatchObject({ available: true, pending: false, holder: null });
    });

    test("관리자는 권한자 정보(배지 식별자·대여자·배지 상태)를 본다", async () => {
      ctx.chain.badges.set("31", {
        requestId: "9",
        equipmentId,
        renter: renter.wallet.address,
        status: 2,
      });
      const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(response.body).toMatchObject({
        available: false,
        pending: true,
        holder: {
          badgeId: "31",
          borrower: {
            address: renter.wallet.address,
            name: "대여자",
            department: "대여자 부서",
            contact: "010-2222-3333",
          },
          badgeStatus: "RENTED",
        },
      });
      // 대여자에게는 같은 상태에서도 권한자 정보가 나가지 않는다.
      const hidden = await get(`/api/equipment/${equipmentId}`, renter.access).expect(200);
      expect(hidden.body).toMatchObject({ available: false });
      expect(hidden.body).not.toHaveProperty("holder");
    });

    test("users 행이 없는 대여자는 이름·부서·연락처가 null이다", async () => {
      ctx.chain.badges.set("32", {
        requestId: "9",
        equipmentId,
        renter: "0x0000000000000000000000000000000000000001",
        status: 1,
      });
      const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(response.body.holder.borrower).toEqual({
        address: "0x0000000000000000000000000000000000000001",
        name: null,
        department: null,
        contact: null,
      });
    });

    test("holder 불일치: 신청 없음은 missing-request다", async () => {
      ctx.chain.badges.set("33", {
        requestId: "4242",
        equipmentId,
        renter: renter.wallet.address,
        status: 1,
      });
      const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(response.body.holder).toMatchObject({
        mismatch: true,
        mismatchReasons: ["missing-request"],
      });
    });

    test.each([
      ["2^63 (BIGINT 최댓값 + 1)", (2n ** 63n).toString()],
      ["2^256 - 1 (uint256 최댓값)", (2n ** 256n - 1n).toString()],
      ["0", "0"],
    ])(
      "holder 불일치: 신청 식별자가 request.id 범위(1 이상 BIGINT) 밖(%s)이면 조회하지 않고 missing-request다",
      async (_, requestId) => {
        ctx.chain.badges.set("35", {
          requestId,
          equipmentId,
          renter: renter.wallet.address,
          status: 2,
        });
        const lookups = vi.spyOn(ctx.requests, "findById");
        try {
          const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
          // 반납에 필요한 배지 식별자·대여자·상태는 그대로 보인다.
          expect(response.body).toMatchObject({
            available: false,
            holder: {
              badgeId: "35",
              borrower: {
                address: renter.wallet.address,
                name: "대여자",
                department: "대여자 부서",
                contact: "010-2222-3333",
              },
              badgeStatus: "RENTED",
              mismatch: true,
              mismatchReasons: ["missing-request"],
            },
          });
          expect(lookups).not.toHaveBeenCalled();
        } finally {
          lookups.mockRestore();
        }
      },
    );

    test("holder 불일치: 신청 식별자가 BIGINT 최댓값이면 조회하고, 없으면 missing-request다", async () => {
      const requestId = (2n ** 63n - 1n).toString();
      ctx.chain.badges.set("36", {
        requestId,
        equipmentId,
        renter: renter.wallet.address,
        status: 1,
      });
      const lookups = vi.spyOn(ctx.requests, "findById");
      try {
        const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
        expect(response.body.holder).toMatchObject({
          badgeId: "36",
          badgeStatus: "ISSUED",
          mismatchReasons: ["missing-request"],
        });
        expect(lookups).toHaveBeenCalledExactlyOnceWith(requestId);
      } finally {
        lookups.mockRestore();
      }
    });

    test("상세의 컨트랙트·사본 불일치는 본인 배지일 때만 대여자에게 처리 중이다", async () => {
      // 사본이 없어 불일치다(관리자에게는 처리 중).
      ctx.chain.badges.set("35", {
        requestId: "8",
        equipmentId,
        renter: other.wallet.address,
        status: 1,
      });
      const hidden = await get(`/api/equipment/${equipmentId}`, renter.access).expect(200);
      expect(hidden.body).toMatchObject({ available: false, pending: false });
      const owner = await get(`/api/equipment/${equipmentId}`, other.access).expect(200);
      expect(owner.body).toMatchObject({ available: false, pending: true });
      const shown = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(shown.body).toMatchObject({ available: false, pending: true });
    });

    test("컨트랙트에 유효 대여권이 없고 사본만 남으면 본인 사본일 때만 대여자에게 처리 중이다", async () => {
      ctx.badges.badges.set("36", {
        id: "36",
        requestId: "8",
        equipmentId,
        borrowerAddress: other.wallet.address,
        status: "RENTED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      const hidden = await get(`/api/equipment/${equipmentId}`, renter.access).expect(200);
      expect(hidden.body).toMatchObject({ available: true, pending: false });
      const owner = await get(`/api/equipment/${equipmentId}`, other.access).expect(200);
      expect(owner.body).toMatchObject({ available: true, pending: true });
      const shown = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(shown.body).toMatchObject({ available: true, pending: true });
    });

    test("사본과 일치하면 처리 중이 아니다", async () => {
      ctx.chain.badges.set("34", {
        requestId: "8",
        equipmentId,
        renter: renter.wallet.address,
        status: 1,
      });
      ctx.badges.badges.set("34", {
        id: "34",
        requestId: "8",
        equipmentId,
        borrowerAddress: renter.wallet.address,
        status: "ISSUED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      const response = await get(`/api/equipment/${equipmentId}`, admin.access).expect(200);
      expect(response.body).toMatchObject({ available: false, pending: false });
    });

    test("없는 장비는 not-found, 노드를 읽지 못하면 chain-unavailable", async () => {
      expect((await get("/api/equipment/999", admin.access).expect(404)).body.code).toBe(
        "not-found",
      );
      ctx.chain.unavailable = true;
      expect((await get(`/api/equipment/${equipmentId}`, admin.access).expect(503)).body.code).toBe(
        "chain-unavailable",
      );
    });
  });

  describe("배지 이력 (GET /equipment/{id}/badges)", () => {
    beforeEach(() => {
      ctx.badges.badges.set("41", {
        id: "41",
        requestId: "5",
        equipmentId,
        borrowerAddress: renter.wallet.address,
        status: "RETURNED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      ctx.badges.badges.set("42", {
        id: "42",
        requestId: "6",
        equipmentId,
        borrowerAddress: admin.wallet.address,
        status: "RENTED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      const at = new Date("2026-10-14T00:00:00.000Z");
      ctx.badges.events.push(
        {
          txHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
          logIndex: 2,
          eventType: "ISSUED",
          badgeId: "41",
          signerAddress: admin.wallet.address,
          blockNumber: 3,
          blockTime: at,
        },
        {
          txHash: "0x6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
          logIndex: 1,
          eventType: "RECEIVED",
          badgeId: "41",
          signerAddress: renter.wallet.address,
          blockNumber: 4,
          blockTime: at,
        },
        {
          txHash: "0x5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b467b6ccf6c0c52312",
          logIndex: 1,
          eventType: "ISSUED",
          badgeId: "42",
          signerAddress: admin.wallet.address,
          blockNumber: 5,
          blockTime: at,
        },
      );
    });

    test("관리자는 전체, 대여자는 본인 배지만 본다", async () => {
      const adminPage = await get(
        `/api/equipment/${equipmentId}/badges?size=100`,
        admin.access,
      ).expect(200);
      expect(adminPage.body.total).toBe(3);
      expect(adminPage.body.items.map((item: { badgeId: string }) => item.badgeId)).toEqual([
        "41",
        "41",
        "42",
      ]);
      expect(adminPage.body.items[0]).toMatchObject({
        type: "ISSUED",
        signer: admin.wallet.address,
        blockTime: "2026-10-14T00:00:00.000Z",
      });

      const renterPage = await get(
        `/api/equipment/${equipmentId}/badges?size=100`,
        renter.access,
      ).expect(200);
      expect(renterPage.body.total).toBe(2);
      for (const item of renterPage.body.items) {
        expect(item.badgeId).toBe("41");
      }
    });

    test("페이지로 나눈다", async () => {
      const first = await get(`/api/equipment/${equipmentId}/badges?size=2`, admin.access).expect(
        200,
      );
      expect(first.body).toMatchObject({ total: 3, page: 1, size: 2 });
      expect(first.body.items).toHaveLength(2);
    });

    test.each(["?page=1e300", "?page=1000000001", "?page=9007199254740993"])(
      "페이지 번호 상한을 넘는 %s는 validation-failed(400, page)",
      async (query) => {
        const response = await get(
          `/api/equipment/${equipmentId}/badges${query}`,
          admin.access,
        ).expect(400);
        expect(response.body).toMatchObject({
          code: "validation-failed",
          errors: [{ field: "page", message: "1 이상 1000000000 이하의 정수여야 한다" }],
        });
      },
    );

    test("페이지 번호 상한(1000000000)은 통과하고 빈 페이지다", async () => {
      const response = await get(
        `/api/equipment/${equipmentId}/badges?page=1000000000&size=100`,
        admin.access,
      ).expect(200);
      expect(response.body).toMatchObject({ items: [], total: 3, page: 1_000_000_000, size: 100 });
    });

    test("없는 장비는 not-found, 노드를 읽지 못하면 chain-unavailable", async () => {
      expect((await get("/api/equipment/999/badges", admin.access).expect(404)).body.code).toBe(
        "not-found",
      );
      ctx.chain.unavailable = true;
      expect(
        (await get(`/api/equipment/${equipmentId}/badges`, admin.access).expect(503)).body.code,
      ).toBe("chain-unavailable");
    });
  });

  describe("장비 목록 처리 중", () => {
    test("초기화 미반영이면 전체 처리 중이다", async () => {
      ctx.badges.syncState = {
        chainId: 31337,
        contractAddress: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
        checkedBlockNumber: 7,
        checkedBlockHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
        lastAppliedBlockNumber: 7,
        lastAppliedBlockHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
        runToken: "0193c925-3c8d-7e9c-9c1e-9b2e9b2e9b2e",
      };
      ctx.chain.latestBlock = 7n;
      // 저장된 해시와 다른 해시를 노드가 돌려주면 초기화가 미반영된 것이다.
      ctx.chain.blockHashes.set(
        "7",
        "0x6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      );
      const response = await get("/api/equipment", renter.access).expect(200);
      expect(response.body.syncPending).toBe(true);
      for (const item of response.body.items) {
        expect(item.pending).toBe(true);
      }
    });

    test("대여자는 본인 배지에 걸린 반영 대기만 처리 중으로 본다", async () => {
      issuedTo(renter.wallet.address);
      const own = await get("/api/equipment", renter.access).expect(200);
      expect(own.body.syncPending).toBe(false);
      expect(own.body.items).toMatchObject([{ id: equipmentId, pending: true }]);
    });

    test("남의 배지에 걸린 반영 대기는 대여자에게 처리 중이 아니고 관리자에게는 처리 중이다", async () => {
      issuedTo(other.wallet.address);
      const hidden = await get("/api/equipment", renter.access).expect(200);
      expect(hidden.body.syncPending).toBe(false);
      expect(hidden.body.items).toMatchObject([{ id: equipmentId, pending: false }]);
      const owner = await get("/api/equipment", other.access).expect(200);
      expect(owner.body.items).toMatchObject([{ id: equipmentId, pending: true }]);
      const shown = await get("/api/equipment", admin.access).expect(200);
      expect(shown.body.items).toMatchObject([{ id: equipmentId, pending: true }]);
    });

    test("수령 로그는 사본의 대여자로 본인 여부를 판단한다", async () => {
      ctx.chain.latestBlock = 9n;
      ctx.badges.badges.set("52", {
        id: "52",
        requestId: "6",
        equipmentId,
        borrowerAddress: other.wallet.address,
        status: "ISSUED",
        issuedAt: null,
        receivedAt: null,
        returnedAt: null,
        issuerAddress: null,
      });
      ctx.chain.presetLogs = [
        {
          txHash: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a8",
          logIndex: 3,
          blockNumber: 9,
          kind: "received",
          badgeId: "52",
          requestId: null,
          equipmentId: null,
          renter: null,
        },
      ];
      const hidden = await get("/api/equipment", renter.access).expect(200);
      expect(hidden.body.items).toMatchObject([{ pending: false }]);
      const owner = await get("/api/equipment", other.access).expect(200);
      expect(owner.body.items).toMatchObject([{ pending: true }]);
    });
  });
});
