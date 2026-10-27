// 인증이 필요한 조회(GET) 응답에 Cache-Control: no-store가 붙는지 경로 정의로 확인한다(2026-10-22 결정 "GET 유지").
// 응답 헤더 자체는 경로별 HTTP 테스트가 확인한다. 이 테스트는 새 경로가 헤더를 빠뜨리지 않게 막는다.
import "reflect-metadata";
import { RequestMethod } from "@nestjs/common";
import { GUARDS_METADATA, HEADERS_METADATA, METHOD_METADATA } from "@nestjs/common/constants.js";
import { describe, expect, test } from "vitest";
import { AuthController } from "../auth/auth.controller.ts";
import { EquipmentController } from "../equipment/equipment.controller.ts";
import { EquipmentCategoriesController } from "../equipment-categories/equipment-categories.controller.ts";
import { RequestsController } from "../requests/requests.controller.ts";
import { StatisticsController } from "../statistics/statistics.controller.ts";
import { TransactionsController } from "../transactions/transactions.controller.ts";
import { MeController } from "../users/me.controller.ts";
import { UsersAdminController } from "../users/users-admin.controller.ts";

const CONTROLLERS = [
  AuthController,
  EquipmentController,
  EquipmentCategoriesController,
  RequestsController,
  StatisticsController,
  TransactionsController,
  MeController,
  UsersAdminController,
];

/**
 * 응답 객체(@Res)에 직접 헤더를 쓰는 경로. 데코레이터 메타데이터가 없으므로
 * HTTP 테스트(test/http/equipment/equipment.http.test.ts 사진 조회)가 no-store를 확인한다.
 */
const SETS_HEADER_ITSELF = new Set(["EquipmentController.photo"]);

interface Route {
  readonly name: string;
  readonly headers: readonly { name: string; value: string }[];
}

function authenticatedGetRoutes(): Route[] {
  const routes: Route[] = [];
  for (const controller of CONTROLLERS) {
    const prototype: object = controller.prototype;
    for (const key of Object.getOwnPropertyNames(prototype)) {
      const handler: unknown = Object.getOwnPropertyDescriptor(prototype, key)?.value;
      if (key === "constructor" || typeof handler !== "function") {
        continue;
      }
      if (Reflect.getMetadata(METHOD_METADATA, handler) !== RequestMethod.GET) {
        continue;
      }
      const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, handler);
      if (!Array.isArray(guards) || guards.length === 0) {
        continue;
      }
      const headers: unknown = Reflect.getMetadata(HEADERS_METADATA, handler);
      routes.push({
        name: `${controller.name}.${key}`,
        headers: Array.isArray(headers) ? headers : [],
      });
    }
  }
  return routes;
}

describe("인증이 필요한 GET 응답의 Cache-Control", () => {
  const routes = authenticatedGetRoutes();

  test("신청 목록·사용자 목록이 대상에 들어 있다", () => {
    const names = routes.map((route) => route.name);
    expect(names).toContain("RequestsController.list");
    expect(names).toContain("UsersAdminController.list");
    expect(names).toContain("MeController.getMe");
  });

  test.each(routes.filter((route) => !SETS_HEADER_ITSELF.has(route.name)))(
    "$name 은 no-store다",
    (route) => {
      expect(route.headers).toContainEqual({ name: "Cache-Control", value: "no-store" });
    },
  );
});
