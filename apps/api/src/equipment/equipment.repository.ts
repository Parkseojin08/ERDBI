// equipment 테이블의 SQL(DB 테이블 목록 3.2). 이 테이블을 쓰는 SQL은 여기에만 둔다.
// badge는 읽기만 한다(대여 가능 여부의 DB 사본). 장비 삭제는 없다(원문에 없는 기능).
// 대신 사용 중지(suspended_at)를 둔다(사용자 결정 2026-10-21). 행·사진은 그대로 두고 재개할 수 있다.
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseError, type Pool } from "pg";
import { escapeLike, type PageWindow } from "../common/pagination.ts";
import { ProblemException } from "../common/problem/problem.ts";
import { PG_POOL } from "../infra/db/db.module.ts";
import { availableSql } from "./availability.ts";

export interface Equipment {
  /** 장비 식별자(BIGINT). 온체인에 기록하는 값이라 10진수 문자열로 다룬다 */
  readonly id: string;
  readonly name: string;
  /** 사진의 R2 객체 식별자. 사진이 없으면 null */
  readonly photoId: string | null;
  /** 분류 식별자(10진수 문자열). 미분류면 null */
  readonly categoryId: string | null;
  /** 분류 이름. 미분류면 null */
  readonly categoryName: string | null;
  /** 사용 중지면 true(suspended_at이 있다) */
  readonly suspended: boolean;
}

/** 목록의 한 행: 대여 가능 여부(DB 사본)를 더한다 */
export interface EquipmentListItem extends Equipment {
  /** 유효 배지(ISSUED·RENTED)가 없으면 true. 최종 유효 여부는 컨트랙트가 기준이다 */
  readonly available: boolean;
}

export interface NewEquipment {
  readonly name: string;
  readonly photoId: string | null;
  /** 분류 식별자. 넣지 않으면 미분류(null) */
  readonly categoryId?: string | null;
}

/** 바꿀 값만 넣는다. 넣지 않은 값은 그대로 둔다. categoryId는 null이면 미분류로 바꾼다 */
export interface EquipmentChanges {
  readonly name?: string;
  readonly photoId?: string;
  readonly categoryId?: string | null;
}

export interface UpdatedEquipment {
  readonly equipment: Equipment;
  /** 수정 전 photo_id. 사진을 바꿨으면 이 객체를 지운다 */
  readonly previousPhotoId: string | null;
}

export interface EquipmentSearch extends PageWindow {
  /** 장비명 검색어. 없으면 전체 */
  readonly q?: string;
  /** 분류 거름. 없으면 전체, null이면 미분류(category_id IS NULL)만, 식별자면 그 분류만 */
  readonly categoryId?: string | null;
}

const COLUMNS = `e.id::text AS id, e.name, e.photo_id AS "photoId",
  e.category_id::text AS "categoryId",
  (SELECT c.name FROM equipment_category c WHERE c.id = e.category_id) AS "categoryName",
  e.suspended_at IS NOT NULL AS suspended`;

/** PostgreSQL foreign_key_violation. equipment의 외래 키는 category_id 하나다 */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * 서비스가 분류를 확인한 뒤 쓰기 전에 그 분류가 지워지면 외래 키 위반이 난다.
 * 500이 아니라 사전 확인과 같은 validation-failed(categoryId)로 돌려준다.
 */
function rethrowMissingCategory(error: unknown): never {
  if (error instanceof DatabaseError && error.code === FOREIGN_KEY_VIOLATION) {
    throw new ProblemException("validation-failed", {
      errors: [{ field: "categoryId", message: "없는 장비 분류다" }],
    });
  }
  throw error;
}

/** 유효 배지가 없다 = 대여 가능(신청 사전 검사와 같은 판정, availability.ts) */
const AVAILABLE = availableSql("e.id");

@Injectable()
export class EquipmentRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  /** 분류가 그사이 지워졌으면 validation-failed(categoryId)를 던진다 */
  async create(equipment: NewEquipment): Promise<Equipment> {
    const { rows } = await this.pool
      .query<Equipment>(
        `INSERT INTO equipment AS e (name, photo_id, category_id) VALUES ($1, $2, $3::bigint)
         RETURNING ${COLUMNS}`,
        [equipment.name, equipment.photoId, equipment.categoryId ?? null],
      )
      .catch(rethrowMissingCategory);
    const created = rows[0];
    if (created === undefined) {
      throw new Error("equipment INSERT가 행을 돌려주지 않았다");
    }
    return created;
  }

  async findById(id: string): Promise<Equipment | null> {
    const { rows } = await this.pool.query<Equipment>(
      `SELECT ${COLUMNS} FROM equipment e WHERE e.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * 수정: 넣은 값만 바꾸고 수정 전 photo_id를 함께 돌려준다(행을 잠가 같은 문장에서 읽는다).
   * 동시에 두 번 교체해도 각 요청이 자기가 밀어낸 photo_id를 받는다. 장비가 없으면 null.
   * 지정한 분류가 그사이 지워졌으면 validation-failed(categoryId)를 던진다.
   */
  async update(id: string, changes: EquipmentChanges): Promise<UpdatedEquipment | null> {
    const result = await this.pool
      .query<Equipment & { previousPhotoId: string | null }>(
        `UPDATE equipment e
       SET name = COALESCE($2, e.name),
           photo_id = COALESCE($3::uuid, e.photo_id),
           category_id = CASE WHEN $4::boolean THEN $5::bigint ELSE e.category_id END
       FROM (SELECT id, photo_id FROM equipment WHERE id = $1 FOR UPDATE) old
       WHERE e.id = old.id
       RETURNING ${COLUMNS}, old.photo_id AS "previousPhotoId"`,
        [
          id,
          changes.name ?? null,
          changes.photoId ?? null,
          changes.categoryId !== undefined,
          changes.categoryId ?? null,
        ],
      )
      .catch(rethrowMissingCategory);
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    const { previousPhotoId, ...equipment } = row;
    return { equipment, previousPhotoId };
  }

  /**
   * 사용 중지·재개. 중지는 이미 중지된 장비의 시각을 바꾸지 않는다(COALESCE). 장비가 없으면 null.
   * 유효 대여권 확인(컨트랙트)은 서비스가 이 호출 전에 한다(사전 검사).
   */
  async setSuspended(id: string, suspended: boolean): Promise<Equipment | null> {
    const { rows } = await this.pool.query<Equipment>(
      `UPDATE equipment e
       SET suspended_at = CASE WHEN $2::boolean THEN COALESCE(e.suspended_at, now()) ELSE NULL END
       WHERE e.id = $1
       RETURNING ${COLUMNS}`,
      [id, suspended],
    );
    return rows[0] ?? null;
  }

  /**
   * 장비명 검색 목록(백엔드 API 설계 5절). 검색어가 장비명에 들어 있으면 맞는다(대소문자 구분 없음).
   * 대여 가능 여부는 DB 사본으로 계산한다. 최근 등록한 장비가 먼저다.
   * 사용 중지 장비는 유효 배지가 없어도 대여 불가다(신청 사전 검사도 중지를 먼저 거부한다).
   * 분류 거름(categoryId)은 검색어와 함께 쓴다. 없는 분류 식별자면 빈 목록이다.
   */
  async search(search: EquipmentSearch): Promise<{ items: EquipmentListItem[]; total: number }> {
    const pattern = search.q === undefined || search.q === "" ? null : `%${escapeLike(search.q)}%`;
    // $2는 분류로 거를지, $3은 분류 식별자다. $3이 NULL이면 미분류(category_id IS NULL)만 맞는다.
    const where = `($1::text IS NULL OR e.name ILIKE $1 ESCAPE '\\')
      AND (NOT $2::boolean OR e.category_id IS NOT DISTINCT FROM $3::bigint)`;
    const filter = [pattern, search.categoryId !== undefined, search.categoryId ?? null];
    const [items, count] = await Promise.all([
      this.pool.query<EquipmentListItem>(
        `SELECT ${COLUMNS}, (e.suspended_at IS NULL AND ${AVAILABLE}) AS available
         FROM equipment e WHERE ${where}
         ORDER BY e.id DESC LIMIT $4 OFFSET $5`,
        [...filter, search.limit, search.offset],
      ),
      this.pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM equipment e WHERE ${where}`,
        filter,
      ),
    ]);
    return { items: items.rows, total: count.rows[0]?.total ?? 0 };
  }
}
