// @erbdi/shared의 입구. API·수집기·웹이 같아야 하는 규칙만 둔다(구현 계획 4.2).
export {
  isLowercaseAddress,
  isLowercaseHash,
  type LowercaseAddress,
  type LowercaseHash,
  normalizeAddress,
  normalizeHash,
} from "./normalize.ts";
