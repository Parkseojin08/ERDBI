// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.0;

/// @title ERC-5192 Minimal Soulbound NFTs
/// @notice OpenZeppelin 5에 ERC-5192 인터페이스가 없어 표준 문서(https://eips.ethereum.org/EIPS/eip-5192)대로 둔다.
/// @dev 인터페이스 ID는 `locked(uint256)`의 선택자인 0xb45a3c0e이다.
interface IERC5192 {
    /// @notice 토큰이 잠겨(양도 불가) 발급되었음을 알린다. 발급 직후 반드시 낸다.
    event Locked(uint256 tokenId);

    /// @notice 토큰 잠금이 풀렸음을 알린다. 이 서비스는 잠금을 풀지 않으므로 내지 않는다.
    event Unlocked(uint256 tokenId);

    /// @notice 토큰의 잠금 상태. 없는 토큰이면 되돌린다(표준: 무효 토큰 조회는 실패).
    function locked(uint256 tokenId) external view returns (bool);
}
