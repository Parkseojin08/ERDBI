// equipment 쓰기에서 DB 오류를 어떻게 바꾸는지 확인한다(DB 없이, pool.query를 대신한다).
// 실제 SQL 동작은 test/의 통합 테스트가 확인한다.
import { DatabaseError, type Pool } from "pg";
import { describe, expect, test } from "vitest";
import { ProblemException } from "../common/problem/problem.ts";
import { EquipmentRepository } from "./equipment.repository.ts";

function databaseError(code: string): DatabaseError {
  const error = new DatabaseError("시험 오류", 0, "error");
  error.code = code;
  return error;
}

/** query가 항상 주어진 오류로 실패하는 pool */
function failingPool(error: unknown): Pool {
  const pool = {
    query: async () => {
      throw error;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 시험용 가짜 연결
  return pool as unknown as Pool;
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("오류가 나지 않았다");
}

function expectMissingCategory(error: unknown): void {
  if (!(error instanceof ProblemException)) {
    throw new Error("ProblemException이 아니다", { cause: error });
  }
  expect(error.code).toBe("validation-failed");
  expect(error.errors).toEqual([{ field: "categoryId", message: "없는 장비 분류다" }]);
}

describe("EquipmentRepository: 분류 외래 키 위반", () => {
  test("등록 중 분류가 지워지면(23503) validation-failed(categoryId)다", async () => {
    const repository = new EquipmentRepository(failingPool(databaseError("23503")));

    const error = await caught(
      repository.create({ name: "카메라", photoId: null, categoryId: "9" }),
    );
    expectMissingCategory(error);
  });

  test("수정 중 분류가 지워지면(23503) validation-failed(categoryId)다", async () => {
    const repository = new EquipmentRepository(failingPool(databaseError("23503")));

    const error = await caught(repository.update("1", { categoryId: "9" }));
    expectMissingCategory(error);
  });

  test("다른 DB 오류는 그대로 던진다", async () => {
    const original = databaseError("23505");
    const repository = new EquipmentRepository(failingPool(original));

    expect(await caught(repository.create({ name: "카메라", photoId: null }))).toBe(original);
    expect(await caught(repository.update("1", { name: "렌즈" }))).toBe(original);
  });

  test("DB 오류가 아닌 오류도 그대로 던진다", async () => {
    const original = new Error("연결 끊김");
    const repository = new EquipmentRepository(failingPool(original));

    expect(await caught(repository.update("1", { categoryId: null }))).toBe(original);
  });
});
