// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.0;

/// @title ERC-5192 Minimal Soulbound NFTs
/// @notice OpenZeppelin 5에 ERC-5192 인터페이스가 없어 표준 문서(https://eips.ethereum.org/EIPS/eip-5192)대로 둔다.
/// @dev 인터페이스 안의 `///` 주석은 표준 원문(CC0) 그대로이고, 그 아래 `//` 주석은 이 서비스의 설명이다.
///      인터페이스 ID는 `locked(uint256)`의 선택자인 0xb45a3c0e이다.
interface IERC5192 {
    /// @notice Emitted when the locking status is changed to locked.
    /// @dev If a token is minted and the status is locked, this event should be emitted.
    /// @param tokenId The identifier for a token.
    // 잠금 상태가 잠김으로 바뀔 때 내는 이벤트다. 토큰이 잠긴 채 발급될 때에 대해 표준 원문은 "should be emitted"라고 쓴다.
    // 이 서비스의 배지는 항상 잠긴 채 발급되므로 발급할 때마다 낸다.
    event Locked(uint256 tokenId);

    /// @notice Emitted when the locking status is changed to unlocked.
    /// @dev If a token is minted and the status is unlocked, this event should be emitted.
    /// @param tokenId The identifier for a token.
    // 잠금 상태가 풀림으로 바뀔 때 내는 이벤트다. 토큰이 풀린 채 발급될 때에 대해 표준 원문은 "should be emitted"라고 쓴다.
    // 이 서비스는 배지를 풀린 채 발급하지 않고 잠금을 풀지도 않으므로 내지 않는다.
    event Unlocked(uint256 tokenId);

    /// @notice Returns the locking status of an Soulbound Token
    /// @dev SBTs assigned to zero address are considered invalid, and queries
    /// about them do throw.
    /// @param tokenId The identifier for an SBT.
    // 토큰의 잠금 상태를 돌려준다. 0 주소에 배정된 토큰(이 서비스에서는 발급되지 않은 배지)은 무효이고, 그 조회는 되돌린다.
    // 표준은 되돌린다는 것만 정하고 에러 이름은 정하지 않는다.
    function locked(uint256 tokenId) external view returns (bool);
}
