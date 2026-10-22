// equipment_category 테이블의 SQL(DB 테이블 목록 3.8). 이 테이블을 쓰는 SQL은 여기에만 둔다.
// 사용 중 분류 삭제는 DB 외래 키(ON DELETE RESTRICT)가 막고, 여기서 23503을 in-use로 바꾼다.
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseError, type Pool } from "pg";
import { PG_POOL } from "../infra/db/db.module.ts";

export interface EquipmentCategory {
  /** 분류 식별자(BIGINT). 10진수 문자열로 다룬다 */
  readonly id: string;
  readonly name: string;
}

/** PostgreSQL unique_violation */
const UNIQUE_VIOLATION = "23505";
/**
 * 장비가 이 분류를 쓰고 있다. ON DELETE RESTRICT는 restrict_violation(23001)이고,
 * 같은 참조를 NO ACTION으로 바꾸면 foreign_key_violation(23503)이므로 둘 다 사용 중으로 본다.
 */
const IN_USE_CODES = ["23001", "23503"] as const;

export type CategoryWriteResult =
  | { readonly kind: "ok"; readonly category: EquipmentCategory }
  | { readonly kind: "not-found" }
  | { readonly kind: "name-taken" };

export type CategoryDeleteResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not-found" }
  | { readonly kind: "in-use" };

const COLUMNS = `id::text AS id, name`;

@Injectable()
export class EquipmentCategoryRepository {
  private readonly pool: Pool;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.pool = pool;
  }

  async list(): Promise<EquipmentCategory[]> {
    const { rows } = await this.pool.query<EquipmentCategory>(
      `SELECT ${COLUMNS} FROM equipment_category ORDER BY id`,
    );
    return rows;
  }

  async findById(id: string): Promise<EquipmentCategory | null> {
    const { rows } = await this.pool.query<EquipmentCategory>(
      `SELECT ${COLUMNS} FROM equipment_category WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async create(name: string): Promise<CategoryWriteResult> {
    try {
      const { rows } = await this.pool.query<EquipmentCategory>(
        `INSERT INTO equipment_category (name) VALUES ($1) RETURNING ${COLUMNS}`,
        [name],
      );
      const category = rows[0];
      if (category === undefined) {
        throw new Error("equipment_category INSERT가 행을 돌려주지 않았다");
      }
      return { kind: "ok", category };
    } catch (error) {
      if (isDatabaseError(error, UNIQUE_VIOLATION)) {
        return { kind: "name-taken" };
      }
      throw error;
    }
  }

  async update(id: string, name: string): Promise<CategoryWriteResult> {
    try {
      const { rows } = await this.pool.query<EquipmentCategory>(
        `UPDATE equipment_category SET name = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, name],
      );
      const category = rows[0];
      return category === undefined ? { kind: "not-found" } : { kind: "ok", category };
    } catch (error) {
      if (isDatabaseError(error, UNIQUE_VIOLATION)) {
        return { kind: "name-taken" };
      }
      throw error;
    }
  }

  async delete(id: string): Promise<CategoryDeleteResult> {
    try {
      const { rowCount } = await this.pool.query(`DELETE FROM equipment_category WHERE id = $1`, [
        id,
      ]);
      return rowCount === 1 ? { kind: "ok" } : { kind: "not-found" };
    } catch (error) {
      if (IN_USE_CODES.some((code) => isDatabaseError(error, code))) {
        return { kind: "in-use" };
      }
      throw error;
    }
  }
}

function isDatabaseError(error: unknown, code: string): boolean {
  return error instanceof DatabaseError && error.code === code;
}
