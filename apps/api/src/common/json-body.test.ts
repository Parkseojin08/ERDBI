// 본문(@Body)을 받는 경로가 모두 본문 형식을 검사하는지 경로 정의로 확인한다(백엔드 API 설계 4.7절 415).
// 응답 자체는 test/http/common/json-body.http.test.ts와 장비 HTTP 테스트가 확인한다. 이 테스트는 새 경로가 검사를 빠뜨리지 않게 막는다.
import "reflect-metadata";
import { INTERCEPTORS_METADATA, ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js";
import { RouteParamtypes } from "@nestjs/common/enums/route-paramtypes.enum.js";
import { describe, expect, test } from "vitest";
import { AuthController } from "../auth/auth.controller.ts";
import { EquipmentController } from "../equipment/equipment.controller.ts";
import { PhotoUploadInterceptor } from "../equipment/photo/photo-upload.interceptor.ts";
import { EquipmentCategoriesController } from "../equipment-categories/equipment-categories.controller.ts";
import { RequestsController } from "../requests/requests.controller.ts";
import { StatisticsController } from "../statistics/statistics.controller.ts";
import { TransactionsController } from "../transactions/transactions.controller.ts";
import { MeController } from "../users/me.controller.ts";
import { UsersAdminController } from "../users/users-admin.controller.ts";
import { JsonBodyInterceptor } from "./json-body.interceptor.ts";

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

interface BodyRoute {
  readonly name: string;
  readonly interceptors: readonly unknown[];
}

function bodyRoutes(): BodyRoute[] {
  const routes: BodyRoute[] = [];
  for (const controller of CONTROLLERS) {
    const prototype: object = controller.prototype;
    for (const key of Object.getOwnPropertyNames(prototype)) {
      const handler: unknown = Object.getOwnPropertyDescriptor(prototype, key)?.value;
      if (key === "constructor" || typeof handler !== "function") {
        continue;
      }
      const args: unknown = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, key);
      const hasBody =
        typeof args === "object" &&
        args !== null &&
        Object.keys(args).some((name) => name.startsWith(`${RouteParamtypes.BODY}:`));
      if (!hasBody) {
        continue;
      }
      const interceptors: unknown = Reflect.getMetadata(INTERCEPTORS_METADATA, handler);
      routes.push({
        name: `${controller.name}.${key}`,
        interceptors: Array.isArray(interceptors) ? interceptors : [],
      });
    }
  }
  return routes;
}

describe("본문을 받는 경로의 본문 형식 검사", () => {
  const routes = bodyRoutes();

  test("본문을 받는 경로 8개(JSON 6, multipart 2)가 대상이다", () => {
    expect(routes.map((route) => route.name).toSorted()).toEqual([
      "AuthController.login",
      "EquipmentCategoriesController.create",
      "EquipmentCategoriesController.update",
      "EquipmentController.create",
      "EquipmentController.update",
      "MeController.signup",
      "MeController.updateProfile",
      "RequestsController.create",
    ]);
  });

  test.each(routes)("$name 은 JSON 또는 multipart 형식을 검사한다", (route) => {
    const checks = route.interceptors.filter(
      (interceptor) =>
        interceptor === JsonBodyInterceptor || interceptor === PhotoUploadInterceptor,
    );
    expect(checks).toHaveLength(1);
  });
});
