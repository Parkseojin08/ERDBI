// 발급·수령·반납 로그 해석을 확인한다(DB·노드 없이 돈다).
// 시험 로그는 ABI 기준으로 topics·data를 만든다(기준은 packages/contracts/src/abi.ts).
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { type AbiEvent, encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { describe, expect, test } from "vitest";
import { badgeEventTypeOf, decodeBadgeLog, signerOf } from "./events.ts";

const RENTER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ADMIN = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const RENTER_LOWER = RENTER.toLowerCase();
const ADMIN_LOWER = ADMIN.toLowerCase();

type TestEventName =
  | "BadgeIssued"
  | "BadgeReceived"
  | "BadgeReturned"
  | "Transfer"
  | "Locked"
  | "AdminRegistered";

function eventFragment(name: TestEventName): AbiEvent {
  const found = erbdiBadgeAbi.find(
    (item) => item.type === "event" && "name" in item && item.name === name,
  );
  if (found === undefined || found.type !== "event") {
    throw new Error(`ABI에 이벤트가 없다: ${name}`);
  }
  return found;
}

/** ABI 기준으로 시험 로그의 topics·data를 만든다(수집기가 받는 viem 로그와 같은 형식). */
function topicsAndData(
  eventName: TestEventName,
  args: Record<string, bigint | string>,
): { topics: readonly Hex[]; data: Hex } {
  const fragment = eventFragment(eventName);
  const topics = encodeEventTopics({ abi: [fragment], eventName, args })
    .flat()
    .filter((topic): topic is Hex => topic !== null);
  const nonIndexed = fragment.inputs.filter((input) => !input.indexed);
  const values: (bigint | string)[] = [];
  for (const input of nonIndexed) {
    const name = input.name ?? "";
    const value = args[name];
    if (value === undefined) {
      throw new Error(`시험 인자가 없다: ${name}`);
    }
    values.push(value);
  }
  const data = encodeAbiParameters(
    nonIndexed.map((input) => ({ name: input.name ?? "", type: input.type })),
    values,
  );
  return { topics, data };
}

describe("decodeBadgeLog", () => {
  test("발급 로그를 해석한다(주소 소문자)", () => {
    const decoded = decodeBadgeLog(
      topicsAndData("BadgeIssued", {
        badgeId: 1n,
        requestId: 101n,
        equipmentId: 201n,
        renter: RENTER,
        admin: ADMIN,
      }),
    );
    expect(decoded).toEqual({
      kind: "issued",
      badgeId: 1n,
      requestId: 101n,
      equipmentId: 201n,
      renter: RENTER_LOWER,
      admin: ADMIN_LOWER,
    });
  });

  test("수령·반납 로그를 해석한다", () => {
    expect(decodeBadgeLog(topicsAndData("BadgeReceived", { badgeId: 2n, renter: RENTER }))).toEqual(
      { kind: "received", badgeId: 2n, renter: RENTER_LOWER },
    );
    expect(decodeBadgeLog(topicsAndData("BadgeReturned", { badgeId: 2n, admin: ADMIN }))).toEqual({
      kind: "returned",
      badgeId: 2n,
      admin: ADMIN_LOWER,
    });
  });

  test("표준 Transfer 로그를 무시한다", () => {
    const decoded = decodeBadgeLog(
      topicsAndData("Transfer", {
        from: "0x0000000000000000000000000000000000000000",
        to: RENTER,
        tokenId: 1n,
      }),
    );
    expect(decoded).toEqual({ kind: "ignored" });
  });

  test("Locked·AdminRegistered 로그를 무시한다", () => {
    expect(topicsAndData("Locked", { tokenId: 1n })).toBeDefined();
    expect(decodeBadgeLog(topicsAndData("Locked", { tokenId: 1n }))).toEqual({
      kind: "ignored",
    });
    expect(decodeBadgeLog(topicsAndData("AdminRegistered", { admin: ADMIN }))).toEqual({
      kind: "ignored",
    });
  });

  test("형식이 맞지 않는 로그를 무시한다", () => {
    expect(decodeBadgeLog({ topics: [], data: "0x" })).toEqual({ kind: "ignored" });
  });
});

describe("badgeEventTypeOf·signerOf", () => {
  test("종류 코드와 서명자를 돌려준다", () => {
    const issued = decodeBadgeLog(
      topicsAndData("BadgeIssued", {
        badgeId: 1n,
        requestId: 101n,
        equipmentId: 201n,
        renter: RENTER,
        admin: ADMIN,
      }),
    );
    expect(badgeEventTypeOf(issued)).toBe("ISSUED");
    expect(signerOf(issued)).toBe(ADMIN_LOWER);

    const received = decodeBadgeLog(
      topicsAndData("BadgeReceived", { badgeId: 1n, renter: RENTER }),
    );
    expect(badgeEventTypeOf(received)).toBe("RECEIVED");
    expect(signerOf(received)).toBe(RENTER_LOWER);

    const ignored = decodeBadgeLog({ topics: [], data: "0x" });
    expect(badgeEventTypeOf(ignored)).toBeNull();
    expect(signerOf(ignored)).toBeNull();
  });
});
