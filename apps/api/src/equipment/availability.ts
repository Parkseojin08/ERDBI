// 장비의 "대여 가능·불가" 판정(DB 설계의 장비 현재 상태 계산, 원본 1.2): 그 장비에 유효 배지
// (수령 전 승인 ISSUED, 대여 중 RENTED)의 사본이 없으면 대여 가능이다. RETURNED만 있으면 가능이다.
// 이 판정은 DB 사본 기준이라 장비 목록의 표시와 신청 사전 검사가 같은 SQL을 쓴다.
// 최종 유효 여부와 장비별 중복 대여 차단은 컨트랙트가 강제한다(사전 검사일 뿐이다).

/** `equipmentIdSql`(SQL 식)이 가리키는 장비에 유효 배지가 없으면 참인 SQL 조건 */
export function availableSql(equipmentIdSql: string): string {
  return `NOT EXISTS (
  SELECT 1 FROM badge b
  WHERE b.equipment_id = ${equipmentIdSql} AND b.status IN ('ISSUED', 'RENTED')
)`;
}
