// 장비 사용 중지 SQL을 실제 PostgreSQL에서 확인한다(마이그레이션 0005, 사용자 결정 2026-10-21).
// 실행 전 npm run db:migrate로 0005까지 적용한다. 만든 행은 각 시험 뒤에 지운다.
// badge 행은 수집기가 쓰는 사본이다. 여기서는 대여 가능 계산을 확인하려고 시험 데이터로만 넣고 지운다.
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { EquipmentRepository } from "../src/equipment/equipment.repository.ts";
import { RequestsRepository } from "../src/requests/requests.repository.ts";
import { loadTestConfig, randomAddress } from "./support.ts";

const PAGE = { limit: 50, offset: 0 };

describe("장비 사용 중지 (PostgreSQL)", () => {
  let pool: Pool;
  let equipment: EquipmentRepository;
  let requests: RequestsRepository;
  const equipmentIds: string[] = [];
  const badgeIds: string[] = [];
  /** 다른 데이터와 겹치지 않게 장비명에 넣는 표시(ASCII) */
  let marker: string;

  async function createEquipment(name: string) {
    const created = await equipment.create({ name: `${marker} ${name}`, photoId: null });
    equipmentIds.push(created.id);
    return created;
  }

  async function suspendedAt(id: string): Promise<Date | null | undefined> {
    const { rows } = await pool.query<{ at: Date | null }>(
      "SELECT suspended_at AS at FROM equipment WHERE id = $1",
      [id],
    );
    return rows[0]?.at;
  }

  async function listed(id: string) {
    const { items } = await equipment.search({ ...PAGE, q: marker });
    return items.find((item) => item.id === id);
  }

  /** 배지 사본을 시험 데이터로 넣는다. 식별자는 실제 배지와 겹치지 않게 크게 잡는다 */
  async function insertBadge(equipmentId: string, status: "ISSUED" | "RETURNED") {
    const id = BigInt(`0x${randomBytes(12).toString("hex")}`).toString();
    badgeIds.push(id);
    await pool.query(
      `INSERT INTO badge (id, request_id, equipment_id, borrower_address, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, id, equipmentId, randomAddress(), status],
    );
  }

  beforeAll(() => {
    pool = new Pool({ connectionString: loadTestConfig().databaseUrl });
    equipment = new EquipmentRepository(pool);
    requests = new RequestsRepository(pool);
    marker = `t${randomBytes(6).toString("hex")}`;
  });

  afterEach(async () => {
    await pool.query("DELETE FROM badge WHERE id = ANY($1::numeric[])", [badgeIds.splice(0)]);
    const ids = equipmentIds.splice(0);
    await pool.query("DELETE FROM request WHERE equipment_id = ANY($1::bigint[])", [ids]);
    await pool.query("DELETE FROM equipment WHERE id = ANY($1::bigint[])", [ids]);
  });

  afterAll(async () => {
    await pool.end();
  });

  test("등록한 장비는 사용 중이다(suspended_at NULL, suspended false)", async () => {
    const created = await createEquipment("new");

    expect(created.suspended).toBe(false);
    expect(await suspendedAt(created.id)).toBeNull();
    expect(await requests.isEquipmentSuspended(created.id)).toBe(false);
  });

  test("중지하면 시각을 남기고, 다시 중지해도 처음 시각을 바꾸지 않는다", async () => {
    const created = await createEquipment("suspend");

    const suspended = await equipment.setSuspended(created.id, true);
    expect(suspended).toEqual({ ...created, suspended: true });
    const first = await suspendedAt(created.id);
    expect(first).toBeInstanceOf(Date);

    expect((await equipment.setSuspended(created.id, true))?.suspended).toBe(true);
    expect(await suspendedAt(created.id)).toEqual(first);
    expect(await equipment.findById(created.id)).toEqual(suspended);
    expect(await requests.isEquipmentSuspended(created.id)).toBe(true);
  });

  test("재개하면 suspended_at이 NULL로 돌아간다", async () => {
    const created = await createEquipment("resume");
    await equipment.setSuspended(created.id, true);

    expect(await equipment.setSuspended(created.id, false)).toEqual(created);
    expect(await suspendedAt(created.id)).toBeNull();
    expect(await requests.isEquipmentSuspended(created.id)).toBe(false);
  });

  test("없는 장비는 null이다", async () => {
    expect(await equipment.setSuspended("9223372036854775807", true)).toBeNull();
    expect(await requests.isEquipmentSuspended("9223372036854775807")).toBeNull();
  });

  test("목록: 중지 장비는 남고 대여 불가(available false)다. 재개하면 다시 가능이다", async () => {
    const created = await createEquipment("listed");
    await insertBadge(created.id, "RETURNED");
    expect(await listed(created.id)).toMatchObject({ suspended: false, available: true });

    await equipment.setSuspended(created.id, true);
    expect(await listed(created.id)).toMatchObject({ suspended: true, available: false });
    expect((await equipment.search({ ...PAGE, q: marker })).total).toBe(1);

    await equipment.setSuspended(created.id, false);
    expect(await listed(created.id)).toMatchObject({ suspended: false, available: true });
  });

  test("목록: 유효 배지 사본이 있는 장비는 중지 여부와 관계없이 대여 불가다", async () => {
    const created = await createEquipment("rented");
    await insertBadge(created.id, "ISSUED");

    expect(await listed(created.id)).toMatchObject({ suspended: false, available: false });
  });

  test("수정은 중지 상태를 그대로 둔다", async () => {
    const created = await createEquipment("keep");
    await equipment.setSuspended(created.id, true);

    const updated = await equipment.update(created.id, { name: `${marker} renamed` });
    expect(updated?.equipment.suspended).toBe(true);
    expect(await suspendedAt(created.id)).toBeInstanceOf(Date);
  });
});
