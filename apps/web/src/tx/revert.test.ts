// 지갑 오류의 revert 데이터 해석. 에러 이름으로만 대응한다.
import { erbdiBadgeAbi } from "@erbdi/contracts";
import { type Abi, encodeErrorResult, type Hex } from "viem";
import { describe, expect, test } from "vitest";
import {
  revertErrorName,
  revertUnitMessages,
  SIGN_REJECTED_MESSAGE,
  TX_FAILED_MESSAGE,
  txFailureMessage,
} from "./revert.ts";

const ADDRESS = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

/** ABI의 에러 항목에서 revert 데이터를 만든다. 인자는 종류대로 채운다. */
function revertDataOf(errorName: string): Hex {
  const entry = erbdiBadgeAbi.find((item) => item.type === "error" && item.name === errorName);
  if (entry?.type !== "error") throw new Error(`ABI에 에러가 없다: ${errorName}`);
  const args = entry.inputs.map((input) => {
    if (input.type === "address") return ADDRESS;
    if (input.type === "uint8") return 1;
    return 1n;
  });
  const abi: Abi = erbdiBadgeAbi;
  return encodeErrorResult({ abi, errorName, args });
}

function walletError(data: Hex): Error {
  return Object.assign(new Error("gas estimation failed"), { cause: { data } });
}

describe("txFailureMessage", () => {
  test("ABI의 에러 18개가 모두 표에 있다", () => {
    const names = erbdiBadgeAbi
      .filter((item) => item.type === "error")
      .map((item) => (item.type === "error" ? item.name : ""));
    expect(names.toSorted()).toEqual(
      [
        "AdminNotRegistered",
        "AlreadyAdmin",
        "ApprovalNotAllowed",
        "AuthorityCannotBeAdmin",
        "BadgeNotAwaitingReceipt",
        "BadgeNotFound",
        "BadgeNotRented",
        "CallerIsRenter",
        "ERC721InvalidOwner",
        "ERC721NonexistentToken",
        "EquipmentHasActiveBadge",
        "NotAdmin",
        "NotAuthority",
        "NotRenter",
        "RequestAlreadyIssued",
        "TransferNotAllowed",
        "ZeroAdminAddress",
        "ZeroRenterAddress",
      ].toSorted(),
    );
  });

  test("규칙 단위 5개는 단위 문구, 나머지 13개는 트랜잭션 실패다", () => {
    expect(txFailureMessage(walletError(revertDataOf("NotAdmin")), "issue")).toBe(
      revertUnitMessages.admin,
    );
    expect(txFailureMessage(walletError(revertDataOf("EquipmentHasActiveBadge")), "issue")).toBe(
      revertUnitMessages.duplicate,
    );
    expect(txFailureMessage(walletError(revertDataOf("BadgeNotAwaitingReceipt")), "receive")).toBe(
      revertUnitMessages.transitionReceive,
    );
    expect(txFailureMessage(walletError(revertDataOf("BadgeNotRented")), "return")).toBe(
      revertUnitMessages.transitionReturn,
    );
    // 발급은 본인 신청을 막지 않으므로 CallerIsRenter가 나와도 규칙 단위 문구가 없다(트랜잭션 실패).
    expect(txFailureMessage(walletError(revertDataOf("CallerIsRenter")), "issue")).toBe(
      TX_FAILED_MESSAGE,
    );
    expect(txFailureMessage(walletError(revertDataOf("CallerIsRenter")), "return")).toBe(
      revertUnitMessages.selfReturn,
    );
    for (const name of [
      "RequestAlreadyIssued",
      "ZeroRenterAddress",
      "BadgeNotFound",
      "NotRenter",
      "NotAuthority",
      "AuthorityCannotBeAdmin",
      "ZeroAdminAddress",
      "AlreadyAdmin",
      "AdminNotRegistered",
      "TransferNotAllowed",
      "ApprovalNotAllowed",
      "ERC721InvalidOwner",
      "ERC721NonexistentToken",
    ]) {
      expect(txFailureMessage(walletError(revertDataOf(name)), "issue"), name).toBe(
        TX_FAILED_MESSAGE,
      );
    }
  });

  test("지갑 거부는 서명 거부로 따로 표시한다", () => {
    expect(txFailureMessage(Object.assign(new Error("거부"), { code: 4001 }), "issue")).toBe(
      SIGN_REJECTED_MESSAGE,
    );
    // cause로 감싼 거부도 찾는다.
    expect(
      txFailureMessage(Object.assign(new Error("감쌈"), { cause: { code: 4001 } }), "return"),
    ).toBe(SIGN_REJECTED_MESSAGE);
  });

  test("해석이 안 되면 트랜잭션 실패만 보인다", () => {
    expect(txFailureMessage(new Error("알 수 없는 오류"), "issue")).toBe(TX_FAILED_MESSAGE);
    expect(
      txFailureMessage(Object.assign(new Error("데이터 없음"), { cause: {} }), "receive"),
    ).toBe(TX_FAILED_MESSAGE);
  });

  test("revert 원문을 노출하지 않는다", () => {
    const message = txFailureMessage(walletError(revertDataOf("NotAdmin")), "issue");
    expect(message).not.toContain("NotAdmin");
    expect(message).not.toContain(ADDRESS);
  });
});

describe("revertErrorName", () => {
  test("cause를 따라가며 revert 데이터를 읽는다", () => {
    const data = revertDataOf("BadgeNotRented");
    const error = Object.assign(new Error("겉"), {
      cause: Object.assign(new Error("속"), { cause: { data } }),
    });
    expect(revertErrorName(error)).toBe("BadgeNotRented");
  });

  test("해석이 안 되면 null이다", () => {
    expect(revertErrorName(new Error("x"))).toBeNull();
    expect(revertErrorName(null)).toBeNull();
  });
});
