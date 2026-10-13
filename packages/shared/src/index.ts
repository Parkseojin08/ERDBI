// @erbdi/shared의 입구. API·수집기·웹이 같아야 하는 규칙만 둔다(구현 계획 4.2).
export {
  badgeEventTypes,
  badgeStatusCodeFromContract,
  badgeStatusCodeToContract,
  badgeStatusCodes,
  isValidTransition,
  type BadgeEventType,
  type BadgeEventRow,
  type BadgeRow,
  type BadgeStatusCode,
  type SyncStateRow,
} from "./badge.ts";
export {
  badgeEventTypeOf,
  decodeBadgeLog,
  signerOf,
  type BadgeLogInput,
  type DecodedBadgeEvent,
} from "./events.ts";
export {
  detectChainReset,
  type BlockHashLookup,
  type ExpectedChainState,
  type ResetReason,
  type StoredChainState,
} from "./reset-check.ts";
export {
  isLowercaseAddress,
  isLowercaseHash,
  type LowercaseAddress,
  type LowercaseHash,
  normalizeAddress,
  normalizeHash,
} from "./normalize.ts";
