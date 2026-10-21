// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.34;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC165, IERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {IERC5192} from "./IERC5192.sol";

/// @title ErbdiBadge
/// @notice 장비 대여권 디지털 배지. 신청 1건마다 배지 1개를 발급하고, 발급·수령·반납을 역할별 지갑 서명으로 기록한다.
/// @dev ERC-721 + ERC-5192(양도 불가). 전송·위임은 항상 실패하고, 소각과 tokenURI는 없다.
///      규칙(관리자 권한, 장비별 중복 대여, 상태 전환)은 이 컨트랙트가 강제한다.
///      저장 데이터는 스마트 계약 설계 6절 표의 것만 둔다. 시각과 발급·반납 관리자 주소는 저장하지도 이벤트에 담지도 않는다.
///      발급·반납 주체는 트랜잭션을 보낸 주소(서명자)로 확인한다(원본 2.1·2.3, 2026-10-21 결정).
///
///      ERC-721 부분은 OpenZeppelin 5의 IERC721·ERC165를 쓰고 저장·발급만 직접 구현한다.
///      OpenZeppelin ERC721 구현을 상속하면 tokenURI·name·symbol(IERC721Metadata)이 함께 따라와
///      "tokenURI 없음"(스마트 계약 설계 2절)을 ABI 수준에서 지킬 수 없기 때문이다.
///
///      전송·위임 5개 함수는 항상 되돌린다. 상태 변경성은 OpenZeppelin IERC721 선언과 같은 nonpayable이다.
///      EIP-721 원문은 전송 3개와 approve를 payable로 선언하지만(setApprovalForAll은 원문도 nonpayable),
///      caveat에서 더 강한 보장(예: payable -> nonpayable)으로 구현하는 것을 허용한다.
///      이 nonpayable ABI를 유지하려고 pure로 바꾸지 않고,
///      컴파일러의 "pure로 제한할 수 있다" 경고는 virtual 표시로 피한다(동작과 ABI는 같다).
contract ErbdiBadge is ERC165, IERC721, IERC5192 {
    /// @notice 배지 상태. 0은 배지가 없다는 뜻으로만 쓴다(스마트 계약 설계 6절).
    /// @dev 수집기 문서 4.3의 코드와 같은 순서다: Issued=ISSUED(수령 전 승인), Rented=RENTED(대여 중), Returned=RETURNED(반납).
    enum BadgeStatus {
        None,
        Issued,
        Rented,
        Returned
    }

    /// @dev 저장하는 배지 정보. 대여자 주소는 ERC-721 보유자(_owners)를 그대로 쓴다.
    struct BadgeInfo {
        uint256 requestId;
        uint256 equipmentId;
        BadgeStatus status;
    }

    /// @notice 현재 상태 조회 결과.
    struct BadgeView {
        uint256 requestId;
        uint256 equipmentId;
        address renter;
        BadgeStatus status;
    }

    // ---------------------------------------------------------------------
    // 이벤트 (이벤트 수집기와 기록 데이터 3.2). 배지 식별자가 첫 indexed이고 시각 값은 없다.
    // ---------------------------------------------------------------------

    /// @notice 발급(없음 -> 수령 전 승인). indexed: 배지·대여자. 발급 주체(관리자)는 트랜잭션 서명자로 확인하며 이벤트에 담지 않는다.
    event BadgeIssued(
        uint256 indexed badgeId,
        uint256 requestId,
        uint256 equipmentId,
        address indexed renter
    );

    /// @notice 수령(수령 전 승인 -> 대여 중). indexed: 배지·대여자.
    event BadgeReceived(uint256 indexed badgeId, address indexed renter);

    /// @notice 반납(대여 중 -> 반납). indexed: 배지. 반납 확인 관리자는 트랜잭션 서명자로 확인하며 이벤트에 담지 않는다.
    event BadgeReturned(uint256 indexed badgeId);

    /// @notice 관리자 등록. 담는 값은 관리자 주소뿐이다(스마트 계약 설계 3절). 수집기는 읽지 않는다.
    event AdminRegistered(address indexed admin);

    /// @notice 관리자 해제. 담는 값은 관리자 주소뿐이다(스마트 계약 설계 3절). 수집기는 읽지 않는다.
    event AdminRevoked(address indexed admin);

    // ---------------------------------------------------------------------
    // 에러 (스마트 계약 설계 3.1 실패 조건, 이유별 사용자 정의 에러)
    // ---------------------------------------------------------------------

    /// @notice 호출자가 관리자가 아니다 (발급·반납).
    error NotAdmin(address caller);
    /// @notice 호출자가 그 배지의 대여자다. 2026-10-14 결정으로 더 이상 발생하지 않는다(ABI 호환을 위해 정의만 남긴다).
    error CallerIsRenter(address caller);
    /// @notice 발급 대상 대여자 주소가 0이다.
    error ZeroRenterAddress();
    /// @notice 같은 신청으로 이미 배지가 발급되었다 (반납된 배지 포함).
    error RequestAlreadyIssued(uint256 requestId, uint256 badgeId);
    /// @notice 그 장비에 유효 배지(수령 전 승인·대여 중)가 있다.
    error EquipmentHasActiveBadge(uint256 equipmentId, uint256 badgeId);
    /// @notice 그 식별자의 배지가 없다 (수령·반납·현재 상태 조회).
    error BadgeNotFound(uint256 badgeId);
    /// @notice 호출자가 그 배지의 대여자가 아니다 (수령).
    error NotRenter(address caller, uint256 badgeId);
    /// @notice 수령 전 승인 상태가 아니다 (수령).
    error BadgeNotAwaitingReceipt(uint256 badgeId, BadgeStatus status);
    /// @notice 대여 중 상태가 아니다 (반납).
    error BadgeNotRented(uint256 badgeId, BadgeStatus status);
    /// @notice 호출자가 관리 권한이 아니다 (관리자 등록·해제).
    error NotAuthority(address caller);
    /// @notice 관리 권한 주소는 관리자로 등록할 수 없다.
    error AuthorityCannotBeAdmin(address account);
    /// @notice 관리자 주소가 0이다.
    error ZeroAdminAddress();
    /// @notice 이미 관리자다.
    error AlreadyAdmin(address account);
    /// @notice 관리자가 아니다 (관리자 해제).
    error AdminNotRegistered(address account);
    /// @notice 주소가 보유자가 될 수 없다(0 주소 balanceOf). ERC-6093 ERC721InvalidOwner와 같은 선택자다.
    error ERC721InvalidOwner(address owner);
    /// @notice 없는 토큰이다(ownerOf·getApproved·locked). ERC-6093 ERC721NonexistentToken과 같은 선택자다.
    error ERC721NonexistentToken(uint256 tokenId);
    /// @notice 배지는 양도할 수 없다 (transferFrom, safeTransferFrom).
    error TransferNotAllowed();
    /// @notice 배지는 위임할 수 없다 (approve, setApprovalForAll).
    error ApprovalNotAllowed();

    // ---------------------------------------------------------------------
    // 저장 데이터 (스마트 계약 설계 6절)
    // ---------------------------------------------------------------------

    /// @dev 관리 권한(배포 계정). 변경 불가, 이전 없음.
    address private immutable _authority;
    /// @dev 다음 배지 순번. 1부터 시작해 0을 "없음"으로 쓴다.
    uint256 private _nextBadgeId = 1;
    /// @dev 배지 정보: 배지 -> 신청·장비 식별자, 상태.
    mapping(uint256 badgeId => BadgeInfo) private _badges;
    /// @dev 배지 보유자(대여자): 배지 -> 대여자 주소. ERC-721 내부 값이며 발급 뒤 바뀌지 않는다.
    mapping(uint256 badgeId => address renter) private _owners;
    /// @dev 보유 개수: 대여자 주소 -> 배지 개수. ERC-721 balanceOf용.
    mapping(address renter => uint256 count) private _balances;
    /// @dev 신청별 배지: 신청 -> 배지 (0 = 미발급). 반납 뒤에도 남겨 같은 신청의 재발급을 막는다.
    mapping(uint256 requestId => uint256 badgeId) private _badgeByRequest;
    /// @dev 장비별 유효 배지: 장비 -> 배지 (0 = 없음). 발급 때 설정, 반납 때 해제.
    mapping(uint256 equipmentId => uint256 badgeId) private _activeBadgeByEquipment;
    /// @dev 관리자 목록: 주소 -> 관리자 여부.
    mapping(address account => bool) private _admins;

    /// @notice 배포 계정이 관리 권한이 된다. 관리 권한은 관리자 등록·해제만 하며 관리자가 될 수 없다.
    constructor() {
        _authority = msg.sender;
    }

    // ---------------------------------------------------------------------
    // 쓰기 함수 5개 (스마트 계약 설계 3.1)
    // ---------------------------------------------------------------------

    /// @notice 신청·장비 식별자와 대여자 주소로 배지를 발급한다. 상태는 수령 전 승인이다.
    /// @dev 호출자: 관리자. 관리자가 자기 신청(대여자 = 호출자)에도 발급할 수 있다(2026-10-14 결정).
    ///      실패: 관리자 아님, 대여자 주소 0, 같은 신청 재발급, 장비에 유효 배지 있음.
    function issueBadge(
        uint256 requestId,
        uint256 equipmentId,
        address renter
    ) external returns (uint256 badgeId) {
        if (!_admins[msg.sender]) revert NotAdmin(msg.sender);
        if (renter == address(0)) revert ZeroRenterAddress();

        uint256 issuedBadgeId = _badgeByRequest[requestId];
        if (issuedBadgeId != 0) revert RequestAlreadyIssued(requestId, issuedBadgeId);

        uint256 activeBadgeId = _activeBadgeByEquipment[equipmentId];
        if (activeBadgeId != 0) revert EquipmentHasActiveBadge(equipmentId, activeBadgeId);

        badgeId = _nextBadgeId++;
        _badges[badgeId] = BadgeInfo(requestId, equipmentId, BadgeStatus.Issued);
        _badgeByRequest[requestId] = badgeId;
        _activeBadgeByEquipment[equipmentId] = badgeId;
        _owners[badgeId] = renter;
        _balances[renter] += 1;

        // 표준 로그(Transfer, Locked)는 수집기가 읽지 않는다(수집기 문서 3.3).
        emit Transfer(address(0), renter, badgeId);
        emit Locked(badgeId);
        emit BadgeIssued(badgeId, requestId, equipmentId, renter);
    }

    /// @notice 대여자가 배지를 수령한다. 상태가 대여 중으로 바뀐다.
    /// @dev 호출자: 그 배지의 대여자. 실패: 배지 없음, 대여자 아님, 수령 전 승인 아님.
    function receiveBadge(uint256 badgeId) external {
        BadgeInfo storage badge = _badges[badgeId];
        BadgeStatus status = badge.status;
        if (status == BadgeStatus.None) revert BadgeNotFound(badgeId);
        if (_owners[badgeId] != msg.sender) revert NotRenter(msg.sender, badgeId);
        if (status != BadgeStatus.Issued) revert BadgeNotAwaitingReceipt(badgeId, status);

        badge.status = BadgeStatus.Rented;

        emit BadgeReceived(badgeId, msg.sender);
    }

    /// @notice 관리자가 반납을 확인한다. 상태가 반납으로 바뀌고 권한이 끝난다(장비별 유효 배지 해제).
    /// @dev 호출자: 관리자. 실패: 배지 없음, 관리자 아님, 대여 중 아님.
    ///      관리자가 자기 배지(호출자 = 대여자)도 반납 확인할 수 있다(2026-10-14 결정).
    ///      신청별 배지는 남겨 같은 신청의 재발급을 계속 막는다(스마트 계약 설계 6절).
    function returnBadge(uint256 badgeId) external {
        BadgeInfo storage badge = _badges[badgeId];
        BadgeStatus status = badge.status;
        if (status == BadgeStatus.None) revert BadgeNotFound(badgeId);
        if (!_admins[msg.sender]) revert NotAdmin(msg.sender);
        if (status != BadgeStatus.Rented) revert BadgeNotRented(badgeId, status);

        badge.status = BadgeStatus.Returned;
        delete _activeBadgeByEquipment[badge.equipmentId];

        emit BadgeReturned(badgeId);
    }

    /// @notice 관리자 목록에 주소를 추가한다.
    /// @dev 호출자: 관리 권한. 실패: 관리 권한 아님, 관리 권한 주소 등록, 주소 0, 이미 관리자.
    function registerAdmin(address account) external {
        if (msg.sender != _authority) revert NotAuthority(msg.sender);
        if (account == _authority) revert AuthorityCannotBeAdmin(account);
        if (account == address(0)) revert ZeroAdminAddress();
        if (_admins[account]) revert AlreadyAdmin(account);

        _admins[account] = true;

        emit AdminRegistered(account);
    }

    /// @notice 관리자 목록에서 주소를 제거한다. 그 관리자가 발급한 배지는 유지된다.
    /// @dev 호출자: 관리 권한. 실패: 관리 권한 아님, 관리자 아님.
    function revokeAdmin(address account) external {
        if (msg.sender != _authority) revert NotAuthority(msg.sender);
        if (!_admins[account]) revert AdminNotRegistered(account);

        delete _admins[account];

        emit AdminRevoked(account);
    }

    // ---------------------------------------------------------------------
    // 조회 함수 4개 (스마트 계약 설계 3.1)
    // ---------------------------------------------------------------------

    /// @notice 배지의 현재 상태: 신청·장비 식별자, 대여자, 상태. 배지가 없으면 되돌린다.
    function getBadge(uint256 badgeId) external view returns (BadgeView memory) {
        BadgeInfo storage badge = _badges[badgeId];
        if (badge.status == BadgeStatus.None) revert BadgeNotFound(badgeId);
        return BadgeView(badge.requestId, badge.equipmentId, _owners[badgeId], badge.status);
    }

    /// @notice 주소가 관리자인지 여부.
    function isAdmin(address account) external view returns (bool) {
        return _admins[account];
    }

    /// @notice 장비의 유효 배지(수령 전 승인·대여 중) 식별자. 없으면 0.
    function activeBadgeByEquipment(uint256 equipmentId) external view returns (uint256) {
        return _activeBadgeByEquipment[equipmentId];
    }

    /// @notice 신청으로 발급된 배지 식별자(반납된 것 포함). 없으면 0.
    function badgeByRequest(uint256 requestId) external view returns (uint256) {
        return _badgeByRequest[requestId];
    }

    // ---------------------------------------------------------------------
    // ERC-721 표준 조회와 항상 실패하는 전송·위임
    // ---------------------------------------------------------------------

    /// @inheritdoc IERC721
    function balanceOf(address owner) external view returns (uint256) {
        if (owner == address(0)) revert ERC721InvalidOwner(address(0));
        return _balances[owner];
    }

    /// @inheritdoc IERC721
    function ownerOf(uint256 tokenId) public view returns (address) {
        address owner = _owners[tokenId];
        if (owner == address(0)) revert ERC721NonexistentToken(tokenId);
        return owner;
    }

    /// @inheritdoc IERC721
    /// @dev 위임이 없으므로 존재하는 토큰이면 항상 0 주소.
    function getApproved(uint256 tokenId) external view returns (address) {
        ownerOf(tokenId);
        return address(0);
    }

    /// @inheritdoc IERC721
    /// @dev 위임이 없으므로 항상 false.
    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    /// @inheritdoc IERC5192
    /// @dev 존재하는 배지는 반납 뒤에도 항상 true. 없는 배지는 되돌린다(ERC-5192: 무효 토큰 조회는 throw).
    ///      ERC-5192는 에러 이름을 정하지 않아 ownerOf와 같은 ERC721NonexistentToken(ERC-6093의 이름)으로 되돌린다.
    function locked(uint256 tokenId) external view returns (bool) {
        ownerOf(tokenId);
        return true;
    }

    /// @inheritdoc IERC721
    /// @dev 항상 실패.
    function transferFrom(address, address, uint256) external virtual {
        revert TransferNotAllowed();
    }

    /// @inheritdoc IERC721
    /// @dev 항상 실패.
    function safeTransferFrom(address, address, uint256) external virtual {
        revert TransferNotAllowed();
    }

    /// @inheritdoc IERC721
    /// @dev 항상 실패.
    function safeTransferFrom(address, address, uint256, bytes calldata) external virtual {
        revert TransferNotAllowed();
    }

    /// @inheritdoc IERC721
    /// @dev 항상 실패.
    function approve(address, uint256) external virtual {
        revert ApprovalNotAllowed();
    }

    /// @inheritdoc IERC721
    /// @dev 항상 실패.
    function setApprovalForAll(address, bool) external virtual {
        revert ApprovalNotAllowed();
    }

    /// @inheritdoc IERC165
    /// @dev IERC721(0x80ac58cd), IERC5192(0xb45a3c0e), IERC165(0x01ffc9a7)만 참이다. IERC721Metadata는 아니다.
    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IERC721).interfaceId ||
            interfaceId == type(IERC5192).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
