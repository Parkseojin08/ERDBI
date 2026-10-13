# 4단계(장비·신청) API 형식

확정(사용자, 10-13), 기준은 openapi.json

- 상태: `제안` (2026-10-13). 사용자 확정 전이다. 확정하면 컨트롤러·DTO를 붙이고 `apps/api/openapi.json`을 다시 만든 뒤 이 파일은 지운다.
- 범위: 개발 4단계 2.1의 경로 6개. 경로·권한·검사 규칙·테이블·R2 구조는 설계 문서가 이미 정했고(백엔드 API 설계 4·5절, DB 테이블 목록 3.2·3.3, 구현 계획 4.3), 여기서는 설계가 정하지 않은 요청·응답 필드, 상태 코드, 새 오류 코드, 사진 전달 방식만 제안한다.
- 3단계에서 정한 것은 그대로 쓴다: 오류는 RFC 9457(`type` = `urn:erbdi:problem:<code>`, 확장 멤버 `code`·`errors`), 쿠키 인증, GET·HEAD·OPTIONS 외 Origin 확인, 관리자 = 로그인 + 가입 + 컨트랙트 `isAdmin`.
- 이미 구현한 기반(형식과 무관): `apps/api/src/infra/r2/`, `apps/api/src/equipment/`, `apps/api/src/requests/`, `apps/api/src/common/pagination.ts`. 아래 표의 "구현됨"은 그 코드가 이미 그렇게 동작한다는 뜻이고, 다르게 정하면 고친다.

## 1. 결정 필요 항목

| 번호 | 항목 | 선택지 | 추천 | 근거 |
|---|---|---|---|---|
| D1 | 식별자 표기(`equipment.id`·`request.id`) | 가) 10진수 문자열 나) JSON 숫자 | 가 | 온체인에 기록하는 값이고 6단계의 배지 식별자(uint256)는 숫자로 못 담는다. 표기를 하나로 맞춘다. 구현됨(저장소 계층이 문자열로 돌려준다) |
| D2 | 목록 응답 틀 | 가) `{ items, total, page, size }`, 쿼리 `page`(기본 1)·`size`(기본 20, 최대 100) 나) 다른 기본값 | 가 | 설계의 "페이지 번호 + 크기" 그대로. 범위 밖 값은 400 `validation-failed` |
| D3 | 장비 등록·수정의 multipart 필드 | 가) `name`(텍스트)·`photo`(파일 1개). PATCH는 둘 다 선택이고 하나는 있어야 함 나) PATCH도 `name` 필수 | 가 | 사진만 바꾸는 수정이 가능하다. 사진 삭제는 원문에 없어 두지 않는다 |
| D4 | 사진 형식 판단 기준 | 가) 파일 시그니처만 본다 나) 시그니처와 요청이 적은 Content-Type이 모두 맞아야 함 | 가 | 요청이 적은 값은 바꿀 수 있어 믿지 않는다. 판단한 형식을 R2에 저장한다. 구현됨 |
| D5 | 새 오류 코드 | 가) `photo-too-large`(413)·`photo-type-unsupported`(415)·`storage-unavailable`(503) 추가 나) 기존 `payload-too-large`·`unsupported-media-type`·`internal-error` 재사용 | 가 | 웹이 "사진이 너무 크다"와 "요청 본문이 너무 크다"를 code로 구분해 안내한다. 상태 코드는 3단계 규칙(413·415·503)과 같다 |
| D6 | 없는 장비·사진 | 가) 기존 `not-found`(404) 재사용. POST /requests의 없는 장비도 404 나) `equipment-not-found` 추가 | 가 | 코드를 늘리지 않는다. 경로마다 대상이 하나라 뜻이 겹치지 않는다 |
| D7 | 신청 상태 표기 | 가) `status`: `REQUESTED`·`ISSUED`·`RENTED`·`RETURNED`. 쿼리 `status`도 같은 값, 생략하면 전체 나) 배지 없음을 `null`로 | 가 | 배지 상태 코드는 DB 값 그대로 쓰고 "신청"만 더한다. 한국어 표시는 웹이 한다 |
| D8 | 사진 유무 표기와 캐시 | 가) `hasPhoto`(boolean)만 주고 사진 응답은 `Cache-Control: no-store` 나) `photoId`를 주고 웹이 주소에 붙여 캐시 | 가 | R2 키를 화면에 내보내지 않는다. 교체 직후 이전 사진이 보이지 않는다. 로컬 전용이라 캐시 이득이 작다 |
| D9 | 신청 목록의 신청자 정보 | 가) 항상 `requester`(이름·부서·연락처·지갑 주소) 포함 나) 관리자 응답에만 포함 | 가 | 대여자는 본인 신청만 보므로 본인 정보다. 응답 형식이 하나가 된다 |
| D10 | 장비명 검색 방식 | 가) 부분 일치, 대소문자 구분 없음, 최근 등록 순. `q` 100자 이하 나) 앞부분 일치 | 가 | 설계는 "장비명 검색"만 정했다. 구현됨(`ILIKE`, `%`·`_`는 글자 그대로) |
| D11 | 신청 사유 길이 상한 | 가) 상한 없음(DB `TEXT` 그대로), 본문 크기 제한(100 KB)만 나) 1000자 | 가 | "길이는 DB 정의와 같게"(백엔드 API 설계 4절) |
| D12 | 등록 응답 | 가) 201 + 만든 자원 본문 나) 201 + `Location` 헤더 추가 | 가 | 3단계 POST /me와 같다 |
| D13 | multipart 처리 | 가) multer 2.4.0(@nestjs/platform-express가 이미 쓰는 버전)을 직접 의존성으로 올리고 `@types/multer` 추가, 메모리 버퍼 나) 직접 파싱 | 가 | 새로 내려받는 실행 코드는 없다. 파일 1개·`PHOTO_MAX_BYTES` 상한을 파서에서 끊는다 |
| D14 | 고아 객체 경과 시간(`r2:cleanup --older-than`) | 가) 24h 나) 1h 다) 7d | 가 | 업로드부터 DB 갱신까지는 초 단위다. 시험 버킷 수명 주기(1일)와 같은 값. 지금은 인자가 필수이고 기본값이 없다 |
| D15 | 시험 버킷 | `erbdi-photos-test`를 만들고 API 토큰에 권한을 준다(사람 작업) | — | 지금은 AccessDenied(403)라 R2 통합 테스트 3건을 건너뛴다. 개발용 버킷의 실제 이름은 `erbdi`다(구현 계획 4.3은 `erbdi-photos`로 가정) |

안내 문구(웹)는 5절에 제안이 있다.

## 2. 경로별 형식

모든 경로는 `/api` 아래다. 권한 열은 백엔드 API 설계 5절 그대로다.

| 메서드·경로 | 권한 | 요청 | 성공 | 오류(code) |
|---|---|---|---|---|
| POST /equipment | 관리자 | `multipart/form-data`: `name`(필수), `photo`(선택) | 201 `Equipment` | 400 `validation-failed`·`malformed-request`, 401, 403 `origin-not-allowed`·`not-registered`·`admin-required`, 413 `photo-too-large`·`payload-too-large`, 415 `photo-type-unsupported`·`unsupported-media-type`, 503 `chain-unavailable`·`storage-unavailable` |
| PATCH /equipment/{id} | 관리자 | `multipart/form-data`: `name`(선택), `photo`(선택), 하나는 있어야 함 | 200 `Equipment` | 위와 같음 + 404 `not-found` |
| GET /equipment?q=&page=&size= | 가입 | 쿼리 | 200 `EquipmentPage` | 400 `validation-failed`, 401, 403 `not-registered` |
| GET /equipment/{id} | 가입 | — | 200 `Equipment` (현재 상태는 6단계에 더함) | 401, 403, 404 `not-found` |
| GET /equipment/{id}/photo | 가입 | — | 200 사진 바이트 | 401, 403, 404 `not-found`(장비 없음·사진 없음·객체 없음), 503 `storage-unavailable` |
| POST /requests | 가입 | JSON `{ equipmentId, reason }` | 201 `RentalRequest` (`status` = `REQUESTED`) | 400 `validation-failed`, 401, 403 `origin-not-allowed`·`not-registered`, 404 `not-found`(장비 없음) |
| GET /requests?status=&page=&size= | 가입 | 쿼리 | 200 `RentalRequestPage` (관리자 전체, 대여자 본인) | 400 `validation-failed`, 401, 403, 503 `chain-unavailable` |

검사 순서(등록·수정): 권한(가드, 본문을 읽기 전) → multipart 파싱(파일 수·크기 상한) → `name` 공백 제거·빈 값·100자 → 사진 형식(시그니처) → R2 저장 → DB.

- `{id}`가 1 이상의 10진수가 아니면 그런 행이 있을 수 없으므로 404 `not-found`다.
- `name`: 앞뒤 공백을 없앤 뒤 1~100자(`equipment.name VARCHAR(100)`). `reason`: 앞뒤 공백을 없앤 뒤 1자 이상.
- 사진: JPEG·PNG·WebP, `PHOTO_MAX_BYTES`(5242880) 이하. 0바이트 파일은 400 `validation-failed`(`errors[].field` = `photo`).
- GET /requests는 범위(전체·본인)를 정하려고 요청마다 컨트랙트 `isAdmin`을 읽는다. 노드를 읽지 못하면 503이다.
- 사진 응답 헤더: `Content-Type`(R2에 저장한 값), `Content-Length`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

## 3. OpenAPI 초안

```yaml
paths:
  /api/equipment:
    get:
      summary: 장비명 검색 목록, 대여 가능 여부(DB 사본)
      parameters:
        - { name: q, in: query, schema: { type: string, maxLength: 100 } }
        - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
        - { name: size, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 20 } }
      responses:
        "200": { content: { application/json: { schema: { $ref: "#/components/schemas/EquipmentPage" } } } }
    post:
      summary: 장비 등록 (관리자)
      requestBody:
        required: true
        content:
          multipart/form-data:
            schema: { $ref: "#/components/schemas/EquipmentCreateForm" }
      responses:
        "201": { content: { application/json: { schema: { $ref: "#/components/schemas/Equipment" } } } }
  /api/equipment/{id}:
    get:
      summary: 장비 상세 (기본). 현재 상태는 6단계에 더한다
      responses:
        "200": { content: { application/json: { schema: { $ref: "#/components/schemas/Equipment" } } } }
    patch:
      summary: 장비 수정 (관리자). 넣은 값만 바꾼다
      requestBody:
        required: true
        content:
          multipart/form-data:
            schema: { $ref: "#/components/schemas/EquipmentUpdateForm" }
      responses:
        "200": { content: { application/json: { schema: { $ref: "#/components/schemas/Equipment" } } } }
  /api/equipment/{id}/photo:
    get:
      summary: 장비 사진. R2에서 읽어 응답한다
      responses:
        "200":
          headers:
            Cache-Control: { schema: { type: string, example: no-store } }
          content:
            image/jpeg: { schema: { type: string, format: binary } }
            image/png: { schema: { type: string, format: binary } }
            image/webp: { schema: { type: string, format: binary } }
  /api/requests:
    get:
      summary: 신청 목록. 관리자는 전체, 대여자는 본인
      parameters:
        - { name: status, in: query, schema: { $ref: "#/components/schemas/RequestStatus" } }
        - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
        - { name: size, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 20 } }
      responses:
        "200": { content: { application/json: { schema: { $ref: "#/components/schemas/RentalRequestPage" } } } }
    post:
      summary: 신청 (대상 장비 + 사유)
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: "#/components/schemas/RentalRequestCreate" }
      responses:
        "201": { content: { application/json: { schema: { $ref: "#/components/schemas/RentalRequest" } } } }

components:
  schemas:
    RowId:
      type: string
      pattern: "^[1-9][0-9]{0,18}$"
      description: 식별자(BIGINT). 10진수 문자열
      example: "12"
    Equipment:
      type: object
      required: [id, name, hasPhoto]
      properties:
        id: { $ref: "#/components/schemas/RowId" }
        name: { type: string, maxLength: 100 }
        hasPhoto: { type: boolean, description: "true면 GET /api/equipment/{id}/photo로 받는다" }
    EquipmentListItem:
      allOf:
        - $ref: "#/components/schemas/Equipment"
        - type: object
          required: [available]
          properties:
            available: { type: boolean, description: 대여 가능 여부(DB 사본). 유효 배지가 없으면 true }
    EquipmentPage:
      type: object
      required: [items, total, page, size]
      properties:
        items: { type: array, items: { $ref: "#/components/schemas/EquipmentListItem" } }
        total: { type: integer, description: 조건에 맞는 전체 수 }
        page: { type: integer }
        size: { type: integer }
    EquipmentCreateForm:
      type: object
      required: [name]
      properties:
        name: { type: string, minLength: 1, maxLength: 100, description: 앞뒤 공백을 없앤 뒤 1~100자 }
        photo: { type: string, format: binary, description: "JPEG·PNG·WebP, 5242880바이트 이하. 선택" }
    EquipmentUpdateForm:
      type: object
      description: name·photo 중 하나는 있어야 한다
      properties:
        name: { type: string, minLength: 1, maxLength: 100 }
        photo: { type: string, format: binary }
    RequestStatus:
      type: string
      enum: [REQUESTED, ISSUED, RENTED, RETURNED]
      description: 신청 / 수령 전 승인 / 대여 중 / 반납. 배지가 없으면 REQUESTED
    RentalRequestCreate:
      type: object
      required: [equipmentId, reason]
      properties:
        equipmentId: { $ref: "#/components/schemas/RowId" }
        reason: { type: string, minLength: 1, description: 앞뒤 공백을 없앤 뒤 1자 이상 }
    RentalRequest:
      type: object
      required: [id, equipment, reason, status, requester]
      properties:
        id: { $ref: "#/components/schemas/RowId" }
        equipment:
          type: object
          required: [id, name]
          properties:
            id: { $ref: "#/components/schemas/RowId" }
            name: { type: string }
        reason: { type: string }
        status: { $ref: "#/components/schemas/RequestStatus" }
        requester:
          type: object
          required: [name, department, contact, address]
          properties:
            name: { type: string }
            department: { type: string }
            contact: { type: string }
            address: { type: string, pattern: "^0x[0-9a-f]{40}$" }
    RentalRequestPage:
      type: object
      required: [items, total, page, size]
      properties:
        items: { type: array, items: { $ref: "#/components/schemas/RentalRequest" } }
        total: { type: integer }
        page: { type: integer }
        size: { type: integer }
```

## 4. 새 오류 코드 (D5를 가로 정할 때)

| code | 상태 | title |
|---|---|---|
| `photo-too-large` | 413 | 사진이 크기 상한을 넘는다 |
| `photo-type-unsupported` | 415 | 사진은 JPEG·PNG·WebP만 쓸 수 있다 |
| `storage-unavailable` | 503 | 사진 저장소를 읽거나 쓸 수 없다 |

기존 18개에 3개를 더해 21개가 된다. `not-found`·`validation-failed`·`admin-required` 등은 그대로 쓴다.

## 5. 웹 안내 문구 (code별)

| code | 문구 |
|---|---|
| `photo-too-large` | 사진은 5MB 이하만 올릴 수 있습니다. |
| `photo-type-unsupported` | 사진은 JPEG, PNG, WebP 형식만 올릴 수 있습니다. |
| `storage-unavailable` | 사진 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요. |
| `not-found` (장비·신청 화면) | 장비를 찾을 수 없습니다. |
| `admin-required` | 관리자만 쓸 수 있는 기능입니다. |

## 6. 설계가 이미 정했고 구현한 동작 (확정 대상 아님)

- 사진 교체는 새 객체 저장 → DB 갱신 → 이전 객체 삭제 순서다. 이전 객체 삭제가 실패해도 요청은 성공이고 참조 없는 객체만 남는다. DB 저장이 실패하면 방금 올린 객체를 지운다.
- 키는 `equipment/<photo_id>`(UUID v7, 확장자 없음), 형식은 Content-Type으로 저장한다.
- 신청 상태는 `request`에 `badge`를 붙여 계산한다. 4단계에는 배지가 없어 모두 신청이다.
- 대여 가능 여부는 유효 배지(`ISSUED`·`RENTED`) 사본이 없으면 가능이다.
- 대여자는 본인 신청만 본다. 같은 장비 신청 제한은 없다. 장비 삭제·사진 삭제·신청 반려·취소는 없다.
