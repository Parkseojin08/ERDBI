// API 요청·응답 형식. 기준은 apps/api/openapi.json이다.
// 타입은 아래 서술(schemas)에서 만들어지고, 서술이 명세와 같은지는 api-schema.test.ts가 검사한다.
// 명세가 바뀌면 테스트가 실패하므로 서술을 고치면 타입도 함께 바뀐다.

/** 오류 코드. 웹은 이 값으로 분기한다(명세의 ProblemResponse.code). */
export const errorCodes = [
  "validation-failed",
  "malformed-request",
  "siwe-message-invalid",
  "siwe-domain-mismatch",
  "siwe-chain-mismatch",
  "nonce-invalid",
  "signature-invalid",
  "unauthenticated",
  "refresh-token-invalid",
  "origin-not-allowed",
  "not-registered",
  "admin-required",
  "not-found",
  "already-registered",
  "payload-too-large",
  "photo-too-large",
  "unsupported-media-type",
  "photo-type-unsupported",
  "internal-error",
  "chain-unavailable",
  "storage-unavailable",
  "equipment-unavailable",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

/**
 * 스키마 서술. 필드 값은 종류를 뜻한다.
 * string·number·boolean, code(오류 코드), enum:<값>|<값>(문자열 열거), ref:<이름>(다른 스키마),
 * ref:<이름>|null, array:<이름>. multipart 양식의 사진 파일은 string(binary)으로 적는다.
 */
export const schemas = {
  ProblemFieldErrorResponse: {
    required: { field: "string", message: "string" },
    optional: {},
  },
  ProblemResponse: {
    required: {
      type: "string",
      title: "string",
      status: "number",
      instance: "string",
      code: "code",
    },
    optional: { detail: "string", errors: "array:ProblemFieldErrorResponse" },
  },
  UserProfile: {
    required: { id: "string", name: "string", department: "string", contact: "string" },
    optional: {},
  },
  MeResponse: {
    required: {
      address: "string",
      registered: "boolean",
      isAdmin: "boolean",
      user: "ref:UserProfile|null",
    },
    optional: {},
  },
  SignupRequest: {
    required: { name: "string", department: "string", contact: "string" },
    optional: {},
  },
  NonceResponse: {
    required: { nonce: "string", expiresAt: "string" },
    optional: {},
  },
  LoginRequest: {
    required: { message: "string", signature: "string" },
    optional: {},
  },
  LoginResponse: {
    required: { address: "string", registered: "boolean" },
    optional: {},
  },
  EquipmentListItem: {
    required: { id: "string", name: "string", hasPhoto: "boolean", available: "boolean" },
    optional: {},
  },
  EquipmentPage: {
    required: {
      items: "array:EquipmentListItem",
      total: "number",
      page: "number",
      size: "number",
    },
    optional: {},
  },
  EquipmentCreateForm: {
    required: { name: "string" },
    optional: { photo: "string" },
  },
  Equipment: {
    required: { id: "string", name: "string", hasPhoto: "boolean" },
    optional: {},
  },
  EquipmentUpdateForm: {
    required: {},
    optional: { name: "string", photo: "string" },
  },
  RentalRequestCreate: {
    required: { equipmentId: "string", reason: "string" },
    optional: {},
  },
  RentalRequestEquipment: {
    required: { id: "string", name: "string" },
    optional: {},
  },
  RentalRequestRequester: {
    required: { name: "string", department: "string", contact: "string", address: "string" },
    optional: {},
  },
  RentalRequest: {
    required: {
      id: "string",
      equipment: "ref:RentalRequestEquipment",
      reason: "string",
      status: "enum:REQUESTED|ISSUED|RENTED|RETURNED",
      requester: "ref:RentalRequestRequester",
    },
    optional: {},
  },
  RentalRequestPage: {
    required: {
      items: "array:RentalRequest",
      total: "number",
      page: "number",
      size: "number",
    },
    optional: {},
  },
} as const;

export type SchemaName = keyof typeof schemas;

type SplitUnion<S extends string> = S extends `${infer Head}|${infer Tail}`
  ? Head | SplitUnion<Tail>
  : S;

type Resolve<K> = K extends "string"
  ? string
  : K extends "number"
    ? number
    : K extends "boolean"
      ? boolean
      : K extends "code"
        ? ErrorCode
        : K extends `enum:${infer V}`
          ? SplitUnion<V>
          : K extends `array:${infer N extends SchemaName}`
            ? Model<N>[]
            : K extends `ref:${infer N extends SchemaName}|null`
              ? Model<N> | null
              : K extends `ref:${infer N extends SchemaName}`
                ? Model<N>
                : never;

type Fields<F> = { -readonly [K in keyof F]: Resolve<F[K]> };

/** 스키마 이름으로 타입을 얻는다. */
export type Model<N extends SchemaName> = Fields<(typeof schemas)[N]["required"]> &
  Partial<Fields<(typeof schemas)[N]["optional"]>>;

export type Problem = Model<"ProblemResponse">;
export type ProblemFieldError = Model<"ProblemFieldErrorResponse">;
export type UserProfile = Model<"UserProfile">;
export type MeResponse = Model<"MeResponse">;
export type SignupRequest = Model<"SignupRequest">;
export type NonceResponse = Model<"NonceResponse">;
export type LoginRequest = Model<"LoginRequest">;
export type LoginResponse = Model<"LoginResponse">;
export type Equipment = Model<"Equipment">;
export type EquipmentListItem = Model<"EquipmentListItem">;
export type EquipmentPage = Model<"EquipmentPage">;
export type RentalRequestCreate = Model<"RentalRequestCreate">;
export type RentalRequest = Model<"RentalRequest">;
export type RentalRequestPage = Model<"RentalRequestPage">;
export type RequestStatus = RentalRequest["status"];

/** 신청 상태 값(명세의 RentalRequest.status). 목록의 상태별 거름에도 쓴다. */
export const requestStatuses = [
  "REQUESTED",
  "ISSUED",
  "RENTED",
  "RETURNED",
] as const satisfies readonly RequestStatus[];

/** 장비명 최대 글자 수(명세의 EquipmentCreateForm maxLength). */
export const equipmentNameMaxLength = 100;

/** 가입 입력의 최대 글자 수(명세의 SignupRequest maxLength). */
export const signupMaxLength = { name: 50, department: 100, contact: 100 } as const;

/**
 * 웹이 부르는 엔드포인트. request·response는 스키마 이름이고 null은 본문 없음이다.
 * 명세의 경로·메서드·성공 상태·스키마와 같은지 테스트가 검사한다.
 */
export const endpoints = {
  nonce: {
    method: "POST",
    path: "/api/auth/nonce",
    status: 200,
    request: null,
    response: "NonceResponse",
  },
  login: {
    method: "POST",
    path: "/api/auth/login",
    status: 200,
    request: "LoginRequest",
    response: "LoginResponse",
  },
  refresh: {
    method: "POST",
    path: "/api/auth/refresh",
    status: 204,
    request: null,
    response: null,
  },
  logout: {
    method: "POST",
    path: "/api/auth/logout",
    status: 204,
    request: null,
    response: null,
  },
  me: { method: "GET", path: "/api/me", status: 200, request: null, response: "MeResponse" },
  signup: {
    method: "POST",
    path: "/api/me",
    status: 201,
    request: "SignupRequest",
    response: "MeResponse",
  },
  // 경로의 {id}는 장비 식별자로 바꾼다. 장비 등록·수정은 multipart/form-data라 request가 null이고,
  // 사진은 이미지 바이트라 response가 null이다.
  equipmentList: {
    method: "GET",
    path: "/api/equipment",
    status: 200,
    request: null,
    response: "EquipmentPage",
  },
  equipmentCreate: {
    method: "POST",
    path: "/api/equipment",
    status: 201,
    request: null,
    response: "Equipment",
  },
  equipmentGet: {
    method: "GET",
    path: "/api/equipment/{id}",
    status: 200,
    request: null,
    response: "Equipment",
  },
  equipmentUpdate: {
    method: "PATCH",
    path: "/api/equipment/{id}",
    status: 200,
    request: null,
    response: "Equipment",
  },
  equipmentPhoto: {
    method: "GET",
    path: "/api/equipment/{id}/photo",
    status: 200,
    request: null,
    response: null,
  },
  requestCreate: {
    method: "POST",
    path: "/api/requests",
    status: 201,
    request: "RentalRequestCreate",
    response: "RentalRequest",
  },
  requestList: {
    method: "GET",
    path: "/api/requests",
    status: 200,
    request: null,
    response: "RentalRequestPage",
  },
} as const satisfies Record<
  string,
  {
    method: "GET" | "POST" | "PATCH";
    path: `/api/${string}`;
    status: number;
    request: SchemaName | null;
    response: SchemaName | null;
  }
>;

export type EndpointName = keyof typeof endpoints;

function isErrorCode(value: unknown): value is ErrorCode {
  return errorCodes.some((code) => code === value);
}

function isSchemaName(value: string): value is SchemaName {
  return Object.hasOwn(schemas, value);
}

function matchesKind(kind: string, value: unknown): boolean {
  if (kind === "string" || kind === "number" || kind === "boolean") return typeof value === kind;
  if (kind === "code") return isErrorCode(value);
  if (kind.startsWith("enum:")) {
    return typeof value === "string" && kind.slice("enum:".length).split("|").includes(value);
  }
  const [prefix, rest = ""] = kind.split(":");
  const nullable = rest.endsWith("|null");
  const name = nullable ? rest.slice(0, -"|null".length) : rest;
  if (!isSchemaName(name)) return false;
  if (prefix === "array") {
    return Array.isArray(value) && value.every((item: unknown) => isModel(name, item));
  }
  if (nullable && value === null) return true;
  return isModel(name, value);
}

/** 값이 스키마 서술과 맞는지 검사한다. API 응답을 타입으로 받아들이기 전에 쓴다. */
export function isModel<N extends SchemaName>(name: N, value: unknown): value is Model<N> {
  if (typeof value !== "object" || value === null) return false;
  const shape: { required: Record<string, string>; optional: Record<string, string> } =
    schemas[name];
  const record: Record<string, unknown> = { ...value };
  for (const [field, kind] of Object.entries(shape.required)) {
    if (!matchesKind(kind, record[field])) return false;
  }
  for (const [field, kind] of Object.entries(shape.optional)) {
    if (record[field] !== undefined && !matchesKind(kind, record[field])) return false;
  }
  return true;
}
