// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.34;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @notice 시험 전용 컨트랙트. 서비스에 배포하지 않으며 ABI도 내보내지 않는다.
/// @dev "0 주소 발급은 OpenZeppelin 5 ERC721도 거부한다"(스마트 계약 설계 3.1, 미검증이었음)를 확인하려고
///      라이브러리 ERC721을 그대로 쓰는 최소 컨트랙트로 `_mint(address(0), id)`의 실제 실패 이유를 낸다.
///      ErbdiBadge는 직접 검사(ZeroRenterAddress)로 이유를 구분한다.
contract OzMintProbe is ERC721 {
    constructor() ERC721("probe", "PRB") {}

    function mint(address to, uint256 tokenId) external {
        _mint(to, tokenId);
    }
}
