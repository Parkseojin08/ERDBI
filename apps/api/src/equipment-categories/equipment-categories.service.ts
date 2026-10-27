// 장비 분류 처리(2026-10-22 결정). 생성·수정·삭제는 관리자만 하고, 권한 확인은 경로의 가드가 한다.
import { Injectable } from "@nestjs/common";
import { ProblemException } from "../common/problem/problem.ts";
import {
  type EquipmentCategory,
  EquipmentCategoryRepository,
} from "./equipment-category.repository.ts";

@Injectable()
export class EquipmentCategoriesService {
  private readonly categories: EquipmentCategoryRepository;

  constructor(categories: EquipmentCategoryRepository) {
    this.categories = categories;
  }

  list(): Promise<EquipmentCategory[]> {
    return this.categories.list();
  }

  /** 생성. 같은 이름이 있으면 category-name-taken(409). */
  async create(name: string): Promise<EquipmentCategory> {
    const result = await this.categories.create(name);
    if (result.kind === "name-taken") {
      throw new ProblemException("category-name-taken");
    }
    if (result.kind !== "ok") {
      throw new Error("분류 INSERT 결과가 올바르지 않다");
    }
    return result.category;
  }

  /** 이름 수정. 없는 분류면 not-found(404), 이름이 겹치면 category-name-taken(409). */
  async update(id: string, name: string): Promise<EquipmentCategory> {
    const result = await this.categories.update(id, name);
    if (result.kind === "not-found") {
      throw new ProblemException("not-found");
    }
    if (result.kind === "name-taken") {
      throw new ProblemException("category-name-taken");
    }
    return result.category;
  }

  /** 삭제. 장비가 쓰고 있으면 category-in-use(409). 장비의 분류는 DB 외래 키가 지킨다. */
  async delete(id: string): Promise<void> {
    const result = await this.categories.delete(id);
    switch (result.kind) {
      case "ok":
        return;
      case "not-found":
        throw new ProblemException("not-found");
      case "in-use":
        throw new ProblemException("category-in-use");
    }
  }
}
