// @erbdi/shared의 입구. API·수집기·웹이 같아야 하는 규칙만 둔다(구현 계획 4.2).
export {
  type BadgeEventRow,
  type BadgeEventType,
  type BadgeRow,
  type BadgeStatusCode,
  badgeEventTypes,
  badgeStatusCodeFromContract,
  badgeStatusCodes,
  badgeStatusCodeToContract,
  isValidTransition,
  type SyncStateRow,
} from "./badge.ts";
export {
  CONTACT_EXAMPLE,
  CONTACT_PATTERN,
  CONTACT_PATTERN_SOURCE,
  isValidContact,
} from "./contact.ts";
export { DURATION_EXAMPLE, parseDurationMs } from "./duration.ts";
export {
  type BadgeLogInput,
  badgeEventTypeOf,
  type DecodedBadgeEvent,
  decodeBadgeLog,
  signerOf,
} from "./events.ts";
export {
  isLowercaseAddress,
  isLowercaseHash,
  type LowercaseAddress,
  type LowercaseHash,
  normalizeAddress,
  normalizeHash,
} from "./normalize.ts";
export {
  type BlockHashLookup,
  detectChainReset,
  type ExpectedChainState,
  type ResetReason,
  type StoredChainState,
} from "./reset-check.ts";
