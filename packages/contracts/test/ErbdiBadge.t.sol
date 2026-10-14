// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.34;

import {ErbdiBadge} from "../contracts/ErbdiBadge.sol";

/// @dev Hardhat 3 Solidity 테스트가 지원하는 Foundry 호환 치트코드 중 필요한 것만 쓴다.
///      forge-std를 설치하지 않으려고 인터페이스를 직접 둔다.
interface Vm {
    function prank(address msgSender) external;
    function expectRevert(bytes calldata revertData) external;
}

/// @notice 실패 조건(스마트 계약 설계 3.1)과 전송·위임 실패의 Solidity 단위 테스트.
///         이벤트 값·indexed 위치, 배포 주소 같은 외부에서 보이는 항목은 test/ErbdiBadge.ts에서 확인한다.
contract ErbdiBadgeTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    ErbdiBadge private badge;
    // 이 테스트 컨트랙트가 배포하므로 관리 권한이다.
    address private constant ADMIN = address(0xA11CE);
    address private constant ADMIN_2 = address(0xA11CE2);
    address private constant RENTER = address(0xB0B);
    address private constant RENTER_2 = address(0xB0B2);
    address private constant STRANGER = address(0xDEAD);

    uint256 private constant REQ_1 = 101;
    uint256 private constant REQ_2 = 102;
    uint256 private constant EQ_1 = 201;
    uint256 private constant EQ_2 = 202;

    function setUp() public {
        badge = new ErbdiBadge();
        badge.registerAdmin(ADMIN);
        badge.registerAdmin(ADMIN_2);
    }

    // ---- 발급 ---------------------------------------------------------

    function test_Issue_Success() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        require(badgeId == 1, "first badge id is 1");
        ErbdiBadge.BadgeView memory info = badge.getBadge(badgeId);
        require(info.requestId == REQ_1 && info.equipmentId == EQ_1, "ids recorded");
        require(info.renter == RENTER, "renter recorded");
        require(info.status == ErbdiBadge.BadgeStatus.Issued, "status issued");
        require(badge.activeBadgeByEquipment(EQ_1) == badgeId, "active badge set");
        require(badge.badgeByRequest(REQ_1) == badgeId, "request badge set");
    }

    function test_Issue_RevertsIfNotAdmin() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotAdmin.selector, STRANGER));
        vm.prank(STRANGER);
        badge.issueBadge(REQ_1, EQ_1, RENTER);
    }

    function test_Issue_SucceedsWhenCallerIsRenter() public {
        // 관리자가 자기 신청(대여자 = 호출자)에 발급한다(2026-10-14 결정).
        vm.prank(ADMIN);
        uint256 badgeId = badge.issueBadge(REQ_1, EQ_1, ADMIN);
        require(badgeId == 1, "first badge id is 1");
        ErbdiBadge.BadgeView memory info = badge.getBadge(badgeId);
        require(info.renter == ADMIN, "renter is caller");
        require(info.status == ErbdiBadge.BadgeStatus.Issued, "status issued");
        require(badge.activeBadgeByEquipment(EQ_1) == badgeId, "active badge set");
        require(badge.badgeByRequest(REQ_1) == badgeId, "request badge set");
    }

    function test_Issue_RevertsIfRenterIsZero() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.ZeroRenterAddress.selector));
        vm.prank(ADMIN);
        badge.issueBadge(REQ_1, EQ_1, address(0));
    }

    function test_Issue_RevertsIfRequestAlreadyIssued() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        vm.expectRevert(
            abi.encodeWithSelector(ErbdiBadge.RequestAlreadyIssued.selector, REQ_1, badgeId)
        );
        vm.prank(ADMIN);
        badge.issueBadge(REQ_1, EQ_2, RENTER_2);
    }

    function test_Issue_RevertsIfEquipmentHasActiveBadge() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        vm.expectRevert(
            abi.encodeWithSelector(ErbdiBadge.EquipmentHasActiveBadge.selector, EQ_1, badgeId)
        );
        vm.prank(ADMIN);
        badge.issueBadge(REQ_2, EQ_1, RENTER_2);
    }

    // ---- 수령 ---------------------------------------------------------

    function test_Receive_RevertsIfBadgeNotFound() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.BadgeNotFound.selector, 9));
        vm.prank(RENTER);
        badge.receiveBadge(9);
    }

    function test_Receive_RevertsIfNotRenter() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotRenter.selector, RENTER_2, badgeId));
        vm.prank(RENTER_2);
        badge.receiveBadge(badgeId);
    }

    function test_Receive_RevertsIfNotAwaitingReceipt() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        vm.prank(RENTER);
        badge.receiveBadge(badgeId);
        vm.expectRevert(
            abi.encodeWithSelector(
                ErbdiBadge.BadgeNotAwaitingReceipt.selector,
                badgeId,
                ErbdiBadge.BadgeStatus.Rented
            )
        );
        vm.prank(RENTER);
        badge.receiveBadge(badgeId);
    }

    // ---- 반납 ---------------------------------------------------------

    function test_Return_RevertsIfBadgeNotFound() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.BadgeNotFound.selector, 9));
        vm.prank(ADMIN);
        badge.returnBadge(9);
    }

    function test_Return_RevertsIfNotAdmin() public {
        uint256 badgeId = _issueAndReceive(REQ_1, EQ_1, RENTER);
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotAdmin.selector, RENTER));
        vm.prank(RENTER);
        badge.returnBadge(badgeId);
    }

    function test_Return_SucceedsWhenCallerIsRenter() public {
        // 관리자가 자기 신청으로 발급하고 수령한 뒤 자기 배지를 반납 확인한다(2026-10-14 결정).
        vm.prank(ADMIN);
        uint256 badgeId = badge.issueBadge(REQ_1, EQ_1, ADMIN);
        vm.prank(ADMIN);
        badge.receiveBadge(badgeId);
        vm.prank(ADMIN);
        badge.returnBadge(badgeId);
        require(
            badge.getBadge(badgeId).status == ErbdiBadge.BadgeStatus.Returned,
            "status returned"
        );
        require(badge.activeBadgeByEquipment(EQ_1) == 0, "active badge cleared");
    }

    function test_Return_RevertsIfNotRented() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        vm.expectRevert(
            abi.encodeWithSelector(
                ErbdiBadge.BadgeNotRented.selector,
                badgeId,
                ErbdiBadge.BadgeStatus.Issued
            )
        );
        vm.prank(ADMIN);
        badge.returnBadge(badgeId);
    }

    function test_Return_ThenNewRequestOnSameEquipment() public {
        uint256 first = _issueAndReceive(REQ_1, EQ_1, RENTER);
        vm.prank(ADMIN);
        badge.returnBadge(first);
        require(badge.activeBadgeByEquipment(EQ_1) == 0, "active badge cleared");
        require(badge.badgeByRequest(REQ_1) == first, "request badge kept");

        uint256 second = _issue(REQ_2, EQ_1, RENTER_2);
        require(second == first + 1, "new badge issued for same equipment");

        vm.expectRevert(
            abi.encodeWithSelector(ErbdiBadge.RequestAlreadyIssued.selector, REQ_1, first)
        );
        vm.prank(ADMIN);
        badge.issueBadge(REQ_1, EQ_2, RENTER);
    }

    // ---- 관리자 등록·해제 ------------------------------------------------

    function test_Register_RevertsIfNotAuthority() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotAuthority.selector, ADMIN));
        vm.prank(ADMIN);
        badge.registerAdmin(STRANGER);
    }

    function test_Register_RevertsIfAuthorityAddress() public {
        vm.expectRevert(
            abi.encodeWithSelector(ErbdiBadge.AuthorityCannotBeAdmin.selector, address(this))
        );
        badge.registerAdmin(address(this));
    }

    function test_Register_RevertsIfZeroAddress() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.ZeroAdminAddress.selector));
        badge.registerAdmin(address(0));
    }

    function test_Register_RevertsIfAlreadyAdmin() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.AlreadyAdmin.selector, ADMIN));
        badge.registerAdmin(ADMIN);
    }

    function test_Revoke_RevertsIfNotAuthority() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotAuthority.selector, ADMIN));
        vm.prank(ADMIN);
        badge.revokeAdmin(ADMIN_2);
    }

    function test_Revoke_RevertsIfNotAdmin() public {
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.AdminNotRegistered.selector, STRANGER));
        badge.revokeAdmin(STRANGER);
    }

    function test_Revoke_KeepsIssuedBadge() public {
        uint256 badgeId = _issueAndReceive(REQ_1, EQ_1, RENTER);
        badge.revokeAdmin(ADMIN);
        require(!badge.isAdmin(ADMIN), "revoked");
        require(badge.getBadge(badgeId).status == ErbdiBadge.BadgeStatus.Rented, "badge kept");
        vm.expectRevert(abi.encodeWithSelector(ErbdiBadge.NotAdmin.selector, ADMIN));
        vm.prank(ADMIN);
        badge.returnBadge(badgeId);
    }

    // ---- 전송·위임은 항상 실패, locked는 참 -------------------------------

    function test_Transfer_AlwaysReverts() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        bytes memory expected = abi.encodeWithSelector(ErbdiBadge.TransferNotAllowed.selector);

        vm.expectRevert(expected);
        vm.prank(RENTER);
        badge.transferFrom(RENTER, STRANGER, badgeId);

        vm.expectRevert(expected);
        vm.prank(RENTER);
        badge.safeTransferFrom(RENTER, STRANGER, badgeId);

        vm.expectRevert(expected);
        vm.prank(RENTER);
        badge.safeTransferFrom(RENTER, STRANGER, badgeId, "");

        require(badge.ownerOf(badgeId) == RENTER, "owner unchanged");
    }

    function test_Approve_AlwaysReverts() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        bytes memory expected = abi.encodeWithSelector(ErbdiBadge.ApprovalNotAllowed.selector);

        vm.expectRevert(expected);
        vm.prank(RENTER);
        badge.approve(STRANGER, badgeId);

        vm.expectRevert(expected);
        vm.prank(RENTER);
        badge.setApprovalForAll(STRANGER, true);

        require(badge.getApproved(badgeId) == address(0), "no approval");
        require(!badge.isApprovedForAll(RENTER, STRANGER), "no operator");
    }

    function test_Locked_IsTrueInEveryStatus() public {
        uint256 badgeId = _issue(REQ_1, EQ_1, RENTER);
        require(badge.locked(badgeId), "locked when issued");
        vm.prank(RENTER);
        badge.receiveBadge(badgeId);
        require(badge.locked(badgeId), "locked when rented");
        vm.prank(ADMIN);
        badge.returnBadge(badgeId);
        require(badge.locked(badgeId), "locked when returned");
    }

    function testFuzz_Transfer_AlwaysReverts(address caller, address to, uint256 tokenId) public {
        vm.prank(caller);
        try badge.transferFrom(caller, to, tokenId) {
            revert("transfer must fail");
        } catch (bytes memory reason) {
            require(
                keccak256(reason) ==
                    keccak256(abi.encodeWithSelector(ErbdiBadge.TransferNotAllowed.selector)),
                "wrong reason"
            );
        }
    }

    function testFuzz_Approve_AlwaysReverts(address caller, address to, uint256 tokenId) public {
        vm.prank(caller);
        try badge.approve(to, tokenId) {
            revert("approve must fail");
        } catch (bytes memory reason) {
            require(
                keccak256(reason) ==
                    keccak256(abi.encodeWithSelector(ErbdiBadge.ApprovalNotAllowed.selector)),
                "wrong reason"
            );
        }
    }

    // ---- 도우미 ----------------------------------------------------------

    function _issue(uint256 requestId, uint256 equipmentId, address renter) private returns (uint256) {
        vm.prank(ADMIN);
        return badge.issueBadge(requestId, equipmentId, renter);
    }

    function _issueAndReceive(
        uint256 requestId,
        uint256 equipmentId,
        address renter
    ) private returns (uint256 badgeId) {
        badgeId = _issue(requestId, equipmentId, renter);
        vm.prank(renter);
        badge.receiveBadge(badgeId);
    }
}
