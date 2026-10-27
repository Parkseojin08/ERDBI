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
  "account-withdrawn",
  "admin-withdrawal-denied",
  "already-registered",
  "category-name-taken",
  "category-in-use",
  "payload-too-large",
  "photo-too-large",
  "unsupported-media-type",
  "photo-type-unsupported",
  "internal-error",
  "chain-unavailable",
  "storage-unavailable",
  "equipment-unavailable",
  "request-in-progress",
  "request-already-issued",
  "equipment-badge-active",
  "equipment-suspended",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

/**
 * 스키마 서술. 필드 값은 종류를 뜻한다.
 * string·number·boolean, code(오류 코드), enum:<값>|<값>(문자열 열거), ref:<이름>(다른 스키마),
 * ref:<이름>|null, string|null(null 허용 문자열), array:<이름>, array-enum:<값>|<값>(문자열 열거 배열).
 * multipart 양식의 사진 파일은 string(binary)으로 적는다.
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
    required: { name: "string", department: "string", contact: "string" },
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
  ProfileRequest: {
    required: { name: "string", department: "string", contact: "string" },
    optional: {},
  },
  UserSummary: {
    required: { id: "string", name: "string", department: "string" },
    optional: {},
  },
  UserPage: {
    required: { items: "array:UserSummary", total: "number", page: "number", size: "number" },
    optional: {},
  },
  EquipmentCategory: {
    required: { id: "string", name: "string" },
    optional: {},
  },
  EquipmentCategoryList: {
    required: { items: "array:EquipmentCategory" },
    optional: {},
  },
  EquipmentCategoryRequest: {
    required: { name: "string" },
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
    required: {
      id: "string",
      name: "string",
      hasPhoto: "boolean",
      categoryId: "string|null",
      categoryName: "string|null",
      available: "boolean",
      pending: "boolean",
    },
    optional: {},
  },
  EquipmentPage: {
    required: {
      items: "array:EquipmentListItem",
      total: "number",
      page: "number",
      size: "number",
      syncPending: "boolean",
    },
    optional: {},
  },
  EquipmentCreateForm: {
    required: { name: "string" },
    optional: { categoryId: "string", photo: "string" },
  },
  EquipmentAdminListItem: {
    required: {
      id: "string",
      name: "string",
      hasPhoto: "boolean",
      categoryId: "string|null",
      categoryName: "string|null",
      available: "boolean",
      pending: "boolean",
      suspended: "boolean",
    },
    optional: {},
  },
  EquipmentAdminPage: {
    required: {
      items: "array:EquipmentAdminListItem",
      total: "number",
      page: "number",
      size: "number",
      syncPending: "boolean",
    },
    optional: {},
  },
  Equipment: {
    required: {
      id: "string",
      name: "string",
      hasPhoto: "boolean",
      categoryId: "string|null",
      categoryName: "string|null",
      suspended: "boolean",
    },
    optional: {},
  },
  EquipmentUpdateForm: {
    required: {},
    optional: { name: "string", categoryId: "string", photo: "string" },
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
      pending: "boolean",
    },
    optional: {},
  },
  RentalRequestPage: {
    required: {
      items: "array:RentalRequest",
      total: "number",
      page: "number",
      size: "number",
      syncPending: "boolean",
    },
    optional: {},
  },
  TransactionStatus: {
    required: { hash: "string", result: "enum:pending|confirmed|failed|unrelated" },
    optional: {},
  },
  IssueInput: {
    required: { requestId: "string", equipmentId: "string", renter: "string" },
    optional: {},
  },
  BadgeState: {
    required: {
      id: "string",
      status: "enum:ISSUED|RENTED|RETURNED",
      mismatch: "boolean",
      mismatchReasons: "array-enum:equipment|renter",
    },
    optional: {},
  },
  BadgeHistoryItem: {
    required: {
      badgeId: "string",
      type: "enum:ISSUED|RECEIVED|RETURNED",
      signer: "string",
      blockTime: "string",
      txHash: "string",
    },
    optional: {},
  },
  RentalRequestDetail: {
    required: {
      id: "string",
      equipment: "ref:RentalRequestEquipment",
      reason: "string",
      requester: "ref:RentalRequestRequester",
      status: "enum:REQUESTED|ISSUED|RENTED|RETURNED",
      pending: "boolean",
      history: "array:BadgeHistoryItem",
    },
    optional: { badge: "ref:BadgeState|null" },
  },
  EquipmentDetail: {
    required: {
      id: "string",
      name: "string",
      hasPhoto: "boolean",
      categoryId: "string|null",
      categoryName: "string|null",
      available: "boolean",
      pending: "boolean",
    },
    optional: {},
  },
  Borrower: {
    required: { address: "string" },
    optional: { name: "string|null", department: "string|null", contact: "string|null" },
  },
  Holder: {
    required: {
      badgeId: "string",
      borrower: "ref:Borrower",
      badgeStatus: "enum:ISSUED|RENTED",
      mismatch: "boolean",
      mismatchReasons: "array-enum:equipment|renter|missing-request",
    },
    optional: {},
  },
  EquipmentAdminDetail: {
    required: {
      id: "string",
      name: "string",
      hasPhoto: "boolean",
      categoryId: "string|null",
      categoryName: "string|null",
      available: "boolean",
      pending: "boolean",
      suspended: "boolean",
    },
    optional: { holder: "ref:Holder|null" },
  },
  BadgeHistoryPage: {
    required: {
      items: "array:BadgeHistoryItem",
      total: "number",
      page: "number",
      size: "number",
    },
    optional: {},
  },
  StatisticEquipment: {
    required: {
      equipmentId: "string",
      equipmentName: "string",
      issuedCount: "number",
      rented: "boolean",
    },
    optional: {},
  },
  StatisticRequests: {
    required: { REQUESTED: "number", ISSUED: "number", RENTED: "number", RETURNED: "number" },
    optional: {},
  },
  Statistics: {
    required: {
      equipment: "array:StatisticEquipment",
      requests: "ref:StatisticRequests",
      syncPending: "boolean",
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
        : K extends "string|null"
          ? string | null
          : K extends `enum:${infer V}`
            ? SplitUnion<V>
            : K extends `array-enum:${infer V}`
              ? SplitUnion<V>[]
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
export type ProfileRequest = Model<"ProfileRequest">;
export type UserSummary = Model<"UserSummary">;
export type UserPage = Model<"UserPage">;
export type EquipmentCategory = Model<"EquipmentCategory">;
export type EquipmentCategoryList = Model<"EquipmentCategoryList">;
export type EquipmentCategoryRequest = Model<"EquipmentCategoryRequest">;
export type EquipmentPage = Model<"EquipmentPage">;
export type EquipmentAdminListItem = Model<"EquipmentAdminListItem">;
export type EquipmentAdminPage = Model<"EquipmentAdminPage">;
export type RentalRequestCreate = Model<"RentalRequestCreate">;
export type RentalRequest = Model<"RentalRequest">;
export type RentalRequestPage = Model<"RentalRequestPage">;
export type RequestStatus = RentalRequest["status"];
export type TransactionStatus = Model<"TransactionStatus">;
export type TransactionResult = TransactionStatus["result"];
export type IssueInput = Model<"IssueInput">;
export type BadgeState = Model<"BadgeState">;
export type BadgeHistoryItem = Model<"BadgeHistoryItem">;
export type RentalRequestDetail = Model<"RentalRequestDetail">;
export type EquipmentDetail = Model<"EquipmentDetail">;
export type Borrower = Model<"Borrower">;
export type Holder = Model<"Holder">;
export type EquipmentAdminDetail = Model<"EquipmentAdminDetail">;
export type BadgeHistoryPage = Model<"BadgeHistoryPage">;
export type Statistics = Model<"Statistics">;

/** 신청 상태 값(명세의 RentalRequest.status). 목록의 상태별 거름에도 쓴다. */
export const requestStatuses = [
  "REQUESTED",
  "ISSUED",
  "RENTED",
  "RETURNED",
] as const satisfies readonly RequestStatus[];

/** 장비명 최대 글자 수(명세의 EquipmentCreateForm maxLength). */
export const equipmentNameMaxLength = 100;

/**
 * 장비 목록 분류 거름 쿼리(GET /api/equipment의 categoryId) 형식(명세의 parameter pattern).
 * 분류 식별자 또는 none(미분류)이다.
 */
export const equipmentCategoryFilterPattern = "^(?:none|[1-9][0-9]{0,18})$";

/** 가입 입력의 최대 글자 수(명세의 SignupRequest maxLength). */
export const signupMaxLength = { name: 50, department: 100, contact: 100 } as const;

/**
 * 신청 목록 부서 거름 쿼리(GET /api/requests의 department) 최대 글자 수(명세의 parameter maxLength).
 * users.department 길이와 같다. 앞뒤 공백을 없앤 뒤 1자 이상이다.
 */
export const requestDepartmentMaxLength = 100;

/**
 * 웹이 부르는 엔드포인트. request·response는 스키마 이름이고 null은 본문 없음이다.
 * 명세의 경로·메서드·성공 상태·스키마와 같은지 테스트가 검사한다.
 * responseAnyOf가 있으면 성공 응답이 그 스키마들 중 하나다(장비 목록·상세의 역할별 응답).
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
  profileUpdate: {
    method: "PATCH",
    path: "/api/me",
    status: 200,
    request: "ProfileRequest",
    response: "UserProfile",
  },
  withdraw: {
    method: "POST",
    path: "/api/me/withdraw",
    status: 204,
    request: null,
    response: null,
  },
  usersList: {
    method: "GET",
    path: "/api/users",
    status: 200,
    request: null,
    response: "UserPage",
  },
  categoryList: {
    method: "GET",
    path: "/api/equipment-categories",
    status: 200,
    request: null,
    response: "EquipmentCategoryList",
  },
  categoryCreate: {
    method: "POST",
    path: "/api/equipment-categories",
    status: 201,
    request: "EquipmentCategoryRequest",
    response: "EquipmentCategory",
  },
  categoryUpdate: {
    method: "PATCH",
    path: "/api/equipment-categories/{id}",
    status: 200,
    request: "EquipmentCategoryRequest",
    response: "EquipmentCategory",
  },
  categoryDelete: {
    method: "DELETE",
    path: "/api/equipment-categories/{id}",
    status: 204,
    request: null,
    response: null,
  },
  equipmentList: {
    method: "GET",
    path: "/api/equipment",
    status: 200,
    request: null,
    response: "EquipmentPage",
    responseAnyOf: ["EquipmentPage", "EquipmentAdminPage"],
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
    response: "EquipmentDetail",
    responseAnyOf: ["EquipmentDetail", "EquipmentAdminDetail"],
  },
  equipmentUpdate: {
    method: "PATCH",
    path: "/api/equipment/{id}",
    status: 200,
    request: null,
    response: "Equipment",
  },
  // 사용 중지·재개(관리자). 본문이 없고 응답은 장비(suspended 포함)다.
  equipmentSuspend: {
    method: "POST",
    path: "/api/equipment/{id}/suspend",
    status: 200,
    request: null,
    response: "Equipment",
  },
  equipmentResume: {
    method: "POST",
    path: "/api/equipment/{id}/resume",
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
  transactionStatus: {
    method: "GET",
    path: "/api/transactions/{hash}",
    status: 200,
    request: null,
    response: "TransactionStatus",
  },
  issueInput: {
    method: "GET",
    path: "/api/requests/{id}/issue-input",
    status: 200,
    request: null,
    response: "IssueInput",
  },
  requestDetail: {
    method: "GET",
    path: "/api/requests/{id}",
    status: 200,
    request: null,
    response: "RentalRequestDetail",
  },
  equipmentBadges: {
    method: "GET",
    path: "/api/equipment/{id}/badges",
    status: 200,
    request: null,
    response: "BadgeHistoryPage",
  },
  statistics: {
    method: "GET",
    path: "/api/statistics",
    status: 200,
    request: null,
    response: "Statistics",
  },
} as const satisfies Record<
  string,
  {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    path: `/api/${string}`;
    status: number;
    request: SchemaName | null;
    response: SchemaName | null;
    responseAnyOf?: readonly SchemaName[];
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
  if (kind === "string|null") return value === null || typeof value === "string";
  if (kind === "code") return isErrorCode(value);
  if (kind.startsWith("enum:")) {
    return typeof value === "string" && kind.slice("enum:".length).split("|").includes(value);
  }
  if (kind.startsWith("array-enum:")) {
    if (!Array.isArray(value)) return false;
    const values = kind.slice("array-enum:".length).split("|");
    return value.every((item: unknown) => typeof item === "string" && values.includes(item));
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
