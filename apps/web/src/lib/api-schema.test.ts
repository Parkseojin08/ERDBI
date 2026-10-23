import { readFileSync } from "node:fs";
import { CONTACT_PATTERN_SOURCE } from "@erbdi/shared";
import { describe, expect, test } from "vitest";
import {
  endpoints,
  equipmentCategoryFilterPattern,
  errorCodes,
  isModel,
  requestDepartmentMaxLength,
  schemas,
  signupMaxLength,
} from "./api-schema.ts";

// 웹의 스키마 서술이 api-dev가 확정한 명세(apps/api/openapi.json)와 같은지 검사한다.

interface SpecProperty {
  type?: string;
  nullable?: boolean;
  enum?: string[];
  maxLength?: number;
  pattern?: string;
  $ref?: string;
  allOf?: { $ref: string }[];
  items?: { $ref?: string; type?: string; enum?: string[] };
}
interface SpecSchema {
  properties?: Record<string, SpecProperty>;
  required?: string[];
}
interface SpecContent {
  content?: Record<string, { schema?: { $ref?: string; anyOf?: { $ref?: string }[] } }>;
}
interface SpecParameter {
  name: string;
  in: string;
  required?: boolean;
  schema?: { type?: string; pattern?: string; minLength?: number; maxLength?: number };
}
interface SpecOperation {
  parameters?: SpecParameter[];
  requestBody?: SpecContent;
  responses: Record<string, SpecContent>;
}
interface Spec {
  paths: Record<string, Record<string, SpecOperation>>;
  components: { schemas: Record<string, SpecSchema> };
}

const spec: Spec = JSON.parse(
  readFileSync(new URL("../../../api/openapi.json", import.meta.url), "utf8"),
);

function refName(ref: string | undefined): string | null {
  return ref ? ref.replace("#/components/schemas/", "") : null;
}

/** 명세의 속성을 서술의 종류 문자열로 바꾼다. */
function kindOf(property: SpecProperty, isErrorCode: boolean): string {
  if (property.enum) return isErrorCode ? "code" : `enum:${property.enum.join("|")}`;
  if (property.type === "array") {
    if (property.items?.$ref) return `array:${refName(property.items.$ref)}`;
    if (property.items?.enum) return `array-enum:${property.items.enum.join("|")}`;
    return `array:${property.items?.type ?? "unknown"}`;
  }
  const ref = refName(property.$ref ?? property.allOf?.[0]?.$ref);
  if (ref) return property.nullable ? `ref:${ref}|null` : `ref:${ref}`;
  if (property.nullable) return `${property.type ?? "unknown"}|null`;
  return property.type ?? "unknown";
}

describe("스키마 서술", () => {
  test("명세의 스키마를 빠짐없이 서술한다", () => {
    expect(Object.keys(schemas).toSorted()).toEqual(
      Object.keys(spec.components.schemas).toSorted(),
    );
  });

  test.each(Object.entries(schemas))(
    "%s의 필드·종류·필수 여부가 명세와 같다",
    (name, described) => {
      const specSchema = spec.components.schemas[name];
      if (!specSchema) throw new Error(`명세에 ${name}이 없다`);
      const required = new Set(specSchema.required ?? []);
      const expected: { required: Record<string, string>; optional: Record<string, string> } = {
        required: {},
        optional: {},
      };
      for (const [field, property] of Object.entries(specSchema.properties ?? {})) {
        expected[required.has(field) ? "required" : "optional"][field] = kindOf(
          property,
          name === "ProblemResponse" && field === "code",
        );
      }
      expect(described).toEqual(expected);
    },
  );

  test("오류 코드 목록이 명세와 같다", () => {
    const specCodes = spec.components.schemas.ProblemResponse?.properties?.code?.enum ?? [];
    expect([...errorCodes].toSorted()).toEqual([...specCodes].toSorted());
  });

  test("가입 입력의 최대 글자 수가 명세와 같다", () => {
    const properties = spec.components.schemas.SignupRequest?.properties ?? {};
    expect(signupMaxLength).toEqual({
      name: properties.name?.maxLength,
      department: properties.department?.maxLength,
      contact: properties.contact?.maxLength,
    });
  });

  test.each(["SignupRequest", "ProfileRequest"])(
    "%s의 연락처 pattern이 웹 사전 검사의 정규식(@erbdi/shared)과 같다",
    (name) => {
      const contact = spec.components.schemas[name]?.properties?.contact;
      expect(contact?.pattern).toBe(CONTACT_PATTERN_SOURCE);
    },
  );
});

describe("엔드포인트", () => {
  test.each(Object.entries(endpoints))(
    "%s의 경로·메서드·성공 상태·본문이 명세와 같다",
    (_name, endpoint) => {
      const operation = spec.paths[endpoint.path]?.[endpoint.method.toLowerCase()];
      if (!operation) throw new Error(`명세에 ${endpoint.method} ${endpoint.path}가 없다`);
      const success = operation.responses[String(endpoint.status)];
      expect(success).toBeDefined();
      const schema = success?.content?.["application/json"]?.schema;
      const responseAnyOf = "responseAnyOf" in endpoint ? endpoint.responseAnyOf : undefined;
      if (responseAnyOf) {
        // 역할별 응답(anyOf). 순서와 상관없이 같은 스키마 집합이다.
        expect(schema?.anyOf?.map((item) => refName(item.$ref)).toSorted()).toEqual(
          [...responseAnyOf].toSorted(),
        );
      } else {
        expect(refName(schema?.$ref)).toBe(endpoint.response);
      }
      expect(refName(operation.requestBody?.content?.["application/json"]?.schema?.$ref)).toBe(
        endpoint.request,
      );
    },
  );

  test("장비 목록의 분류 거름 쿼리(categoryId)가 명세와 같다", () => {
    const parameter = spec.paths[endpoints.equipmentList.path]?.get?.parameters?.find(
      (item) => item.name === "categoryId",
    );
    expect(parameter).toMatchObject({ in: "query", required: false });
    expect(parameter?.schema).toMatchObject({
      type: "string",
      pattern: equipmentCategoryFilterPattern,
    });
  });

  test("신청 목록의 부서 거름 쿼리(department)가 명세와 같다", () => {
    const parameter = spec.paths[endpoints.requestList.path]?.get?.parameters?.find(
      (item) => item.name === "department",
    );
    expect(parameter).toMatchObject({ in: "query", required: false });
    expect(parameter?.schema).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: requestDepartmentMaxLength,
    });
    // users.department 길이(가입 입력의 부서 상한)와 같다.
    expect(requestDepartmentMaxLength).toBe(signupMaxLength.department);
  });

  test("명세의 모든 경로·메서드를 웹이 알고 있다", () => {
    const inSpec = Object.entries(spec.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );
    const inWeb = Object.values(endpoints).map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(inWeb.toSorted()).toEqual(inSpec.toSorted());
  });
});

describe("isModel", () => {
  const user = { id: "0199", name: "가", department: "나", contact: "010-1234-5678" };
  const me = { address: "0xabc", registered: true, isAdmin: false, user };

  test("서술과 맞는 값을 받아들인다(null 허용 참조, 선택 필드, 배열 포함)", () => {
    expect(isModel("MeResponse", me)).toBe(true);
    expect(isModel("MeResponse", { ...me, registered: false, user: null })).toBe(true);
    const problem = { type: "t", title: "t", status: 400, instance: "/api/me", code: "not-found" };
    expect(isModel("ProblemResponse", problem)).toBe(true);
    expect(
      isModel("ProblemResponse", { ...problem, errors: [{ field: "name", message: "m" }] }),
    ).toBe(true);
  });

  test("필드가 없거나 종류가 다르면 거부한다", () => {
    expect(isModel("MeResponse", null)).toBe(false);
    expect(isModel("MeResponse", { ...me, isAdmin: undefined })).toBe(false);
    expect(isModel("MeResponse", { ...me, isAdmin: "true" })).toBe(false);
    expect(isModel("MeResponse", { ...me, user: { ...user, name: 1 } })).toBe(false);
    expect(isModel("LoginResponse", { address: "0xabc" })).toBe(false);
    const problem = { type: "t", title: "t", status: 400, instance: "/api/me", code: "unknown" };
    expect(isModel("ProblemResponse", problem)).toBe(false);
    expect(isModel("ProblemResponse", { ...problem, code: "not-found", errors: [{}] })).toBe(false);
  });
});
