// 신청 경로(백엔드 API 설계 5절, 개발 4단계 2.1): 신청, 신청 목록(관리자 전체·대여자 본인).
// 신청의 대여 불가 판정은 사본이 대여 불가일 때 컨트랙트로 다시 확인한다(사용자 결정 2026-10-23).
// 신청 목록의 부서 거름(department)은 사용자 결정 2026-10-23(입력된 부서 값으로 바로 거른다).
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { testSession } from "../../../src/testing/fakes.ts";
import { cookieHeader, login } from "../../../src/testing/http.ts";
import { createTestWallet, type TestWallet } from "../../../src/testing/siwe.ts";
import { createTestApp, type TestApp } from "../../../src/testing/test-app.ts";

/** 부서 거름 쿼리(한 쪽 100행) */
function departmentQuery(department: string): string {
  return `?department=${encodeURIComponent(department)}&size=100`;
}

interface Member {
  readonly id: string;
  readonly wallet: TestWallet;
  readonly access: string;
}

describe("신청 경로", () => {
  let ctx: TestApp;
  let admin: Member;
  let alice: Member;
  let bob: Member;

  async function signIn(name: string): Promise<Member> {
    const wallet = createTestWallet();
    const user = await ctx.users.create(
      {
        name,
        department: `${name} 부서`,
        contact: "010-2222-3333",
        walletAddress: wallet.address,
      },
      testSession(),
    );
    if (user === null) {
      throw new Error("시험 사용자를 만들지 못했다");
    }
    // 신청 저장소 대역이 신청자 정보를 찾을 수 있게 넣어 둔다.
    ctx.requests.users.set(user.id, user);
    return { id: user.id, wallet, access: (await login(ctx, wallet)).access };
  }

  const post = (body: object, access?: string) => {
    const pending = request(ctx.server).post("/api/requests").set("Origin", ctx.config.webOrigin);
    return (
      access === undefined ? pending : pending.set("Cookie", cookieHeader({ erbdi_access: access }))
    ).send(body);
  };

  const list = (query: string, access?: string) => {
    const pending = request(ctx.server).get(`/api/requests${query}`);
    return access === undefined
      ? pending
      : pending.set("Cookie", cookieHeader({ erbdi_access: access }));
  };

  const reasons = async (query: string, access: string): Promise<string[]> =>
    (await list(query, access).expect(200)).body.items.map(
      (item: { reason: string }) => item.reason,
    );

  beforeAll(async () => {
    ctx = await createTestApp();
    ctx.requests.equipment
      .set("1", "노트북")
      .set("2", "카메라")
      .set("3", "삼각대")
      .set("4", "조명");
    admin = await signIn("관리자");
    alice = await signIn("앨리스");
    bob = await signIn("밥");
    // 신청 1~4: 앨리스 2건, 밥 2건
    await post({ equipmentId: "1", reason: "a1" }, alice.access).expect(201);
    await post({ equipmentId: "1", reason: "b1" }, bob.access).expect(201);
    await post({ equipmentId: "2", reason: "a2" }, alice.access).expect(201);
    await post({ equipmentId: "2", reason: "b2" }, bob.access).expect(201);
    ctx.requests.badges.set("1", "RENTED").set("2", "ISSUED").set("4", "RETURNED");
  });

  beforeEach(() => {
    ctx.chain.admins.clear();
    ctx.chain.admins.add(admin.wallet.address);
    ctx.chain.unavailable = false;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("신청 (POST /requests)", () => {
    test("등록하면 상태가 REQUESTED이고 신청자는 로그인한 사용자다", async () => {
      const response = await post(
        { equipmentId: "3", reason: "  촬영 실습  " },
        alice.access,
      ).expect(201);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        id: expect.stringMatching(/^[1-9]\d*$/),
        equipment: { id: "3", name: "삼각대" },
        reason: "촬영 실습",
        status: "REQUESTED",
        requester: {
          name: "앨리스",
          department: "앨리스 부서",
          contact: "010-2222-3333",
          address: alice.wallet.address,
        },
        pending: false,
      });
    });

    test("관리자도 가입한 사용자라 신청할 수 있다", async () => {
      await post({ equipmentId: "1", reason: "관리자 신청" }, admin.access).expect(201);
    });

    test.each([
      ["사유 없음", { equipmentId: "1" }, "reason"],
      ["사유가 빈 값", { equipmentId: "1", reason: "" }, "reason"],
      ["사유가 공백만", { equipmentId: "1", reason: " \n\t " }, "reason"],
      ["사유가 문자열이 아님", { equipmentId: "1", reason: 1 }, "reason"],
      ["장비 없음", { reason: "사유" }, "equipmentId"],
      ["장비가 숫자", { equipmentId: 1, reason: "사유" }, "equipmentId"],
      ["장비가 0", { equipmentId: "0", reason: "사유" }, "equipmentId"],
      ["장비가 숫자가 아님", { equipmentId: "abc", reason: "사유" }, "equipmentId"],
      ["정의되지 않은 필드", { equipmentId: "1", reason: "사유", userId: "x" }, "userId"],
      ["상태를 직접 지정", { equipmentId: "1", reason: "사유", status: "ISSUED" }, "status"],
    ])("%s: validation-failed(400)", async (_name, body, field) => {
      const response = await post(body, alice.access).expect(400);
      expect(response.body).toMatchObject({
        code: "validation-failed",
        errors: [expect.objectContaining({ field })],
      });
    });

    test("사본이 대여 불가이고 컨트랙트에 유효 대여권이 있으면 equipment-unavailable(409)이고 신청을 만들지 않는다", async () => {
      ctx.requests.equipment.set("50", "대여 중 장비");
      ctx.requests.unavailableEquipment.add("50");
      ctx.chain.badges.set("500", {
        requestId: "5000",
        equipmentId: "50",
        renter: bob.wallet.address,
        status: 2, // Rented
      });
      const before = (await list("?size=100", admin.access).expect(200)).body.total;

      const response = await post({ equipmentId: "50", reason: "사유" }, alice.access).expect(409);

      expect(response.headers["content-type"]).toContain("application/problem+json");
      expect(response.body).toMatchObject({
        status: 409,
        code: "equipment-unavailable",
        title: "대여 불가 장비라 신청할 수 없다",
      });
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before);

      // 컨트랙트에서 반납되면 사본이 대여 불가로 남아 있어도(수집기 지연) 컨트랙트 기준으로 받는다.
      ctx.chain.badges.set("500", {
        requestId: "5000",
        equipmentId: "50",
        renter: bob.wallet.address,
        status: 3, // Returned
      });
      const created = await post({ equipmentId: "50", reason: "반납 직후" }, alice.access).expect(
        201,
      );
      expect(created.body).toMatchObject({
        equipment: { id: "50", name: "대여 중 장비" },
        reason: "반납 직후",
        status: "REQUESTED",
        pending: false,
      });
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before + 1);
      ctx.chain.badges.delete("500");
      ctx.requests.unavailableEquipment.delete("50");
    });

    test("사본이 대여 불가이고 컨트랙트에 유효 대여권이 없으면 신청을 만든다(201)", async () => {
      ctx.requests.equipment.set("52", "사본만 대여 중인 장비");
      ctx.requests.unavailableEquipment.add("52");

      const response = await post({ equipmentId: "52", reason: "사유" }, alice.access).expect(201);

      expect(response.body).toMatchObject({ equipment: { id: "52" }, status: "REQUESTED" });
      ctx.requests.unavailableEquipment.delete("52");
    });

    test("사본이 대여 불가이고 노드를 읽지 못하면 chain-unavailable(503)이고 신청을 만들지 않는다", async () => {
      ctx.requests.equipment.set("53", "확인할 수 없는 장비");
      ctx.requests.unavailableEquipment.add("53");
      const before = (await list("?size=100", admin.access).expect(200)).body.total;

      ctx.chain.unavailable = true;
      const response = await post({ equipmentId: "53", reason: "사유" }, alice.access).expect(503);

      expect(response.headers["content-type"]).toContain("application/problem+json");
      expect(response.body).toMatchObject({ status: 503, code: "chain-unavailable" });
      expect(JSON.stringify(response.body)).not.toMatch(/suspend|중지/i);
      ctx.chain.unavailable = false;
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before);
      ctx.requests.unavailableEquipment.delete("53");
    });

    test("사용 중지 장비는 대여 불가와 같은 equipment-unavailable(409)이고 중지를 드러내지 않는다", async () => {
      ctx.requests.equipment.set("51", "중지 장비");
      ctx.requests.suspendedEquipment.add("51");
      const before = (await list("?size=100", admin.access).expect(200)).body.total;

      // 중지 판정은 컨트랙트를 읽지 않는다. 노드가 내려가 있어도 503이 아니라 409다.
      ctx.chain.unavailable = true;
      const reads = vi.spyOn(ctx.chain, "activeBadgeIdByEquipment");
      const response = await post({ equipmentId: "51", reason: "사유" }, alice.access).expect(409);
      expect(reads).not.toHaveBeenCalled();
      reads.mockRestore();
      ctx.chain.unavailable = false;

      expect(response.headers["content-type"]).toContain("application/problem+json");
      expect(response.body).toMatchObject({
        status: 409,
        code: "equipment-unavailable",
        title: "대여 불가 장비라 신청할 수 없다",
      });
      expect(JSON.stringify(response.body)).not.toMatch(/suspend|중지/i);
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before);

      ctx.requests.suspendedEquipment.delete("51");
      await post({ equipmentId: "51", reason: "사유" }, alice.access).expect(201);
    });

    test("같은 장비에 본인의 진행 중 신청(ISSUED)이 있으면 request-in-progress(409)이고 신청을 만들지 않는다", async () => {
      // 밥의 신청 2(장비 1)는 ISSUED다.
      const before = (await list("?size=100", admin.access).expect(200)).body.total;
      const response = await post({ equipmentId: "1", reason: "다시" }, bob.access)
        .expect(409)
        .expect("Content-Type", "application/problem+json; charset=utf-8");
      expect(response.body).toEqual({
        type: "urn:erbdi:problem:request-in-progress",
        title: "같은 장비에 진행 중인 신청이 있다. 반납이 끝난 뒤 다시 신청한다",
        status: 409,
        instance: "/api/requests",
        code: "request-in-progress",
      });
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before);
    });

    test("같은 장비의 본인 신청이 RETURNED면 다시 신청할 수 있다", async () => {
      // 밥의 신청 4(장비 2)는 RETURNED다.
      await post({ equipmentId: "2", reason: "반납 뒤 다시" }, bob.access).expect(201);
    });

    test("없는 장비는 not-found(404)", async () => {
      for (const equipmentId of ["999", "9999999999999999999"]) {
        const response = await post({ equipmentId, reason: "사유" }, alice.access).expect(404);
        expect(response.body.code).toBe("not-found");
      }
    });

    test("로그인·가입·Origin을 확인한다", async () => {
      const body = { equipmentId: "1", reason: "사유" };
      expect((await post(body).expect(401)).body.code).toBe("unauthenticated");

      const { access } = await login(ctx, createTestWallet());
      expect((await post(body, access).expect(403)).body.code).toBe("not-registered");

      const noOrigin = await request(ctx.server)
        .post("/api/requests")
        .set("Cookie", cookieHeader({ erbdi_access: alice.access }))
        .send(body)
        .expect(403);
      expect(noOrigin.body.code).toBe("origin-not-allowed");
    });

    test("본문이 상한(100KB)을 넘으면 payload-too-large(413)이고 신청을 만들지 않는다", async () => {
      const before = (await list("?size=100", admin.access).expect(200)).body.total;
      for (const size of [200_000, 5 * 1024 * 1024]) {
        const response = await post({ equipmentId: "1", reason: "a".repeat(size) }, alice.access)
          .expect(413)
          .expect("Content-Type", "application/problem+json; charset=utf-8");
        expect(response.body).toEqual({
          type: "urn:erbdi:problem:payload-too-large",
          title: "요청 본문이 너무 크다",
          status: 413,
          instance: "/api/requests",
          code: "payload-too-large",
        });
      }
      expect((await list("?size=100", admin.access).expect(200)).body.total).toBe(before);
    });

    test("사본이 대여 가능하면 컨트랙트를 읽지 않아 노드가 내려가 있어도 신청할 수 있다", async () => {
      ctx.chain.unavailable = true;
      const reads = vi.spyOn(ctx.chain, "activeBadgeIdByEquipment");
      await post({ equipmentId: "4", reason: "노드 없이" }, bob.access).expect(201);
      expect(reads).not.toHaveBeenCalled();
      reads.mockRestore();
    });
  });

  describe("신청 목록 (GET /requests)", () => {
    test("대여자는 본인 신청만 본다", async () => {
      const response = await list("?size=100", alice.access).expect(200);

      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body.total).toBe(response.body.items.length);
      expect(response.body.items.length).toBeGreaterThanOrEqual(2);
      for (const item of response.body.items) {
        expect(item.requester.address).toBe(alice.wallet.address);
      }
      expect(await reasons("?size=100", alice.access)).not.toContain("b1");
    });

    test("관리자는 전체를 본다", async () => {
      const all = await reasons("?size=100", admin.access);
      expect(all).toEqual(expect.arrayContaining(["a1", "b1", "a2", "b2"]));
    });

    test("상태는 배지 사본으로 계산하고 상태로 거른다", async () => {
      expect(await reasons("?status=RENTED", admin.access)).toEqual(["a1"]);
      expect(await reasons("?status=ISSUED", admin.access)).toEqual(["b1"]);
      expect(await reasons("?status=RETURNED", admin.access)).toEqual(["b2"]);
      const requested = await list("?status=REQUESTED&size=100", admin.access).expect(200);
      expect(requested.body.items.map((item: { reason: string }) => item.reason)).toContain("a2");
      for (const item of requested.body.items) {
        expect(item.status).toBe("REQUESTED");
      }
    });

    test("대여자의 거름도 본인 신청 안에서만 한다", async () => {
      expect(await reasons("?status=ISSUED", alice.access)).toEqual([]);
      expect(await reasons("?status=ISSUED", bob.access)).toEqual(["b1"]);
    });

    test("관리자 해제 직후 같은 토큰으로는 본인 신청만 보인다", async () => {
      ctx.chain.admins.delete(admin.wallet.address);
      const response = await list("?size=100", admin.access).expect(200);
      for (const item of response.body.items) {
        expect(item.requester.address).toBe(admin.wallet.address);
      }
    });

    test("관리자는 renterId로 대여자 한 명의 신청만 본다", async () => {
      expect(await reasons(`?renterId=${alice.id}&size=100`, admin.access)).toEqual(
        expect.arrayContaining(["a1", "a2"]),
      );
      const aliceOnly = await reasons(`?renterId=${alice.id}&size=100`, admin.access);
      expect(aliceOnly).not.toContain("b1");
      expect(aliceOnly).not.toContain("b2");
      for (const item of (await list(`?renterId=${bob.id}&size=100`, admin.access).expect(200)).body
        .items) {
        expect(item.requester.address).toBe(bob.wallet.address);
      }
    });

    test("관리자의 renterId는 상태 거름과 함께 쓴다", async () => {
      expect(await reasons(`?renterId=${alice.id}&status=RENTED`, admin.access)).toEqual(["a1"]);
      expect(await reasons(`?renterId=${bob.id}&status=RENTED`, admin.access)).toEqual([]);
    });

    test("관리자가 신청이 없는 사용자 renterId를 주면 빈 목록이다", async () => {
      const response = await list(
        `?renterId=00000000-0000-4000-8000-000000000000`,
        admin.access,
      ).expect(200);
      expect(response.body).toMatchObject({ items: [], total: 0 });
    });

    test("대여자는 renterId를 무시하고 본인 신청만 본다", async () => {
      const response = await list(`?renterId=${bob.id}&size=100`, alice.access).expect(200);
      expect(response.body.items.length).toBeGreaterThanOrEqual(2);
      for (const item of response.body.items) {
        expect(item.requester.address).toBe(alice.wallet.address);
      }
      expect(await reasons(`?renterId=${bob.id}&size=100`, alice.access)).not.toContain("b1");
    });

    test("관리자는 department로 그 부서 신청자의 신청만 본다", async () => {
      const response = await list(departmentQuery("앨리스 부서"), admin.access).expect(200);

      expect(response.body.total).toBe(response.body.items.length);
      const reasonsOf = response.body.items.map((item: { reason: string }) => item.reason);
      expect(reasonsOf).toEqual(expect.arrayContaining(["a1", "a2"]));
      expect(reasonsOf).not.toContain("b1");
      expect(reasonsOf).not.toContain("b2");
      for (const item of response.body.items) {
        expect(item.requester).toMatchObject({
          department: "앨리스 부서",
          address: alice.wallet.address,
        });
      }
    });

    test("department는 앞뒤 공백을 없앤 값으로 거른다", async () => {
      expect(await reasons(departmentQuery("  앨리스 부서\t"), admin.access)).toEqual(
        await reasons(departmentQuery("앨리스 부서"), admin.access),
      );
    });

    test("department는 정확히 같은 부서만 맞고(부분 일치·LIKE 아님) 없는 부서는 빈 목록이다", async () => {
      for (const department of [
        "앨리스",
        "앨리스  부서",
        "앨리스 부서x",
        "%",
        "앨리스%",
        "_리스 부서",
        "없는 부서",
      ]) {
        const response = await list(departmentQuery(department), admin.access).expect(200);
        expect(response.body).toMatchObject({ items: [], total: 0 });
      }
    });

    test("관리자의 department는 상태 거름·renterId와 함께 쓴다", async () => {
      expect(
        await reasons(`${departmentQuery("앨리스 부서")}&status=RENTED`, admin.access),
      ).toEqual(["a1"]);
      expect(await reasons(`${departmentQuery("밥 부서")}&status=RENTED`, admin.access)).toEqual(
        [],
      );
      expect(await reasons(`${departmentQuery("밥 부서")}&status=ISSUED`, admin.access)).toEqual([
        "b1",
      ]);
      // 대여자와 부서가 맞으면 그 대여자의 신청, 다르면 빈 목록이다.
      expect(
        await reasons(
          `${departmentQuery("밥 부서")}&renterId=${bob.id}&status=RETURNED`,
          admin.access,
        ),
      ).toEqual(["b2"]);
      expect(
        await list(`${departmentQuery("앨리스 부서")}&renterId=${bob.id}`, admin.access)
          .expect(200)
          .then((response) => response.body),
      ).toMatchObject({ items: [], total: 0 });
    });

    test("department 결과도 페이지로 나누고 전체 수는 거른 결과의 수다", async () => {
      const all = await list(departmentQuery("밥 부서"), admin.access).expect(200);
      const department = encodeURIComponent("밥 부서");
      const first = await list(`?department=${department}&size=1`, admin.access).expect(200);
      const second = await list(`?department=${department}&size=1&page=2`, admin.access).expect(
        200,
      );

      expect(all.body.total).toBeGreaterThanOrEqual(2);
      expect(first.body).toMatchObject({ total: all.body.total, page: 1, size: 1 });
      expect(second.body).toMatchObject({ total: all.body.total, page: 2, size: 1 });
      expect([first.body.items[0].id, second.body.items[0].id]).toEqual(
        all.body.items.slice(0, 2).map((item: { id: string }) => item.id),
      );
    });

    test("대여자는 department를 무시하고 본인 신청만 본다", async () => {
      const own = await reasons("?size=100", alice.access);
      expect(await reasons(departmentQuery("밥 부서"), alice.access)).toEqual(own);
      expect(await reasons(departmentQuery("없는 부서"), alice.access)).toEqual(own);
      expect(own).not.toContain("b1");
    });

    test.each([
      ["빈 값", "?department="],
      ["공백만", "?department=%20%20"],
      ["탭·줄바꿈만", "?department=%09%0A"],
      ["101자", `?department=${encodeURIComponent("가".repeat(101))}`],
      ["여러 번", "?department=a&department=b"],
    ])("잘못된 department(%s): validation-failed(400)", async (_name, query) => {
      for (const access of [admin.access, alice.access]) {
        const response = await list(query, access).expect(400);
        expect(response.body).toMatchObject({
          code: "validation-failed",
          errors: [expect.objectContaining({ field: "department" })],
        });
      }
    });

    test("department는 앞뒤 공백을 없앤 뒤 100자까지 받는다", async () => {
      const response = await list(
        `?department=${encodeURIComponent(` ${"가".repeat(100)} `)}`,
        admin.access,
      ).expect(200);
      expect(response.body).toMatchObject({ items: [], total: 0 });
    });

    test.each([
      "?renterId=abc",
      "?renterId=",
      "?renterId=1",
      "?renterId=00000000-0000-4000-8000-000000000000x",
    ])("잘못된 renterId %s: validation-failed(400)", async (query) => {
      const response = await list(query, admin.access).expect(400);
      expect(response.body).toMatchObject({
        code: "validation-failed",
        errors: [expect.objectContaining({ field: "renterId" })],
      });
    });

    test("페이지 번호와 크기로 나눈다", async () => {
      const first = await list("?size=1", bob.access).expect(200);
      const second = await list("?size=1&page=2", bob.access).expect(200);

      expect(first.body).toMatchObject({ page: 1, size: 1 });
      expect(first.body.items).toHaveLength(1);
      expect(second.body.items).toHaveLength(1);
      expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
      expect(first.body.total).toBeGreaterThanOrEqual(2);
    });

    test.each([
      "?status=PENDING",
      "?status=requested",
      "?status=",
      "?page=0",
      "?page=1e300",
      "?page=1000000001",
      "?size=101",
      "?q=x",
    ])("잘못된 쿼리 %s: validation-failed(400)", async (query) => {
      expect((await list(query, admin.access).expect(400)).body.code).toBe("validation-failed");
    });

    test("노드를 읽지 못하면 chain-unavailable(503)", async () => {
      ctx.chain.unavailable = true;
      expect((await list("", alice.access).expect(503)).body.code).toBe("chain-unavailable");
    });

    test("로그인·가입을 확인한다", async () => {
      expect((await list("").expect(401)).body.code).toBe("unauthenticated");
      const { access } = await login(ctx, createTestWallet());
      expect((await list("", access).expect(403)).body.code).toBe("not-registered");
    });
  });
});
