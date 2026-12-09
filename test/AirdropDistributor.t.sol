// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AirdropDistributor} from "../src/airdrop/AirdropDistributor.sol";

contract AirdropTestToken is ERC20 {
    constructor() ERC20("Airdrop Test", "ADT") {
        _mint(msg.sender, 1_000_000 ether);
    }
}

contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {\n        _mint(msg.sender, 1000 ether);\n    }
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {\n            super._update(from, to, value);\n        }
    }
}

contract AirdropDistributorTest is Test {
    AirdropDistributor internal distributor;
    AirdropTestToken internal token;
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        distributor = new AirdropDistributor();
        token = new AirdropTestToken();
        token.approve(address(distributor), type(uint256).max);
    }

    function testTransfersMultipleRecipientsInOneCall() public {
        address[] memory recipients = new address[](2);
        recipients[0] = alice;
        recipients[1] = bob;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 10 ether;
        amounts[1] = 25 ether;

        distributor.airdrop(token, recipients, amounts);

        assertEq(token.balanceOf(alice), 10 ether);
        assertEq(token.balanceOf(bob), 25 ether);
        assertEq(token.balanceOf(address(this)), 999_965 ether);
    }

    function testRejectsEmptyOrMismatchedArrays() public {
        address[] memory recipients = new address[](1);
        uint256[] memory amounts = new uint256[](0);
        vm.expectRevert(AirdropDistributor.InvalidArrayLength.selector);
        distributor.airdrop(token, recipients, amounts);
    }

    function testRejectsZeroRecipient() public {
        address[] memory recipients = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1;
        vm.expectRevert(abi.encodeWithSelector(AirdropDistributor.ZeroRecipient.selector, 0));
        distributor.airdrop(token, recipients, amounts);
    }

    function testRejectsZeroAmount() public {
        address[] memory recipients = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        recipients[0] = alice;
        vm.expectRevert(abi.encodeWithSelector(AirdropDistributor.ZeroAmount.selector, 0));
        distributor.airdrop(token, recipients, amounts);
    }

    function testRejectsMoreThanMaximumRecipients() public {
        address[] memory recipients = new address[](201);
        uint256[] memory amounts = new uint256[](201);
        for (uint256 i; i < 201; ++i) {
            recipients[i] = address(uint160(i + 1));
            amounts[i] = 1;
        }
        vm.expectRevert(abi.encodeWithSelector(AirdropDistributor.TooManyRecipients.selector, 201, 200));
        distributor.airdrop(token, recipients, amounts);
    }

    function testRejectsDuplicateRecipient() public {
        address[] memory recipients = new address[](2);
        recipients[0] = alice;
        recipients[1] = alice;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 1;
        amounts[1] = 1;
        vm.expectRevert(abi.encodeWithSelector(AirdropDistributor.DuplicateRecipient.selector, 1));
        distributor.airdrop(token, recipients, amounts);
    }

    function testRejectsFeeOnTransferToken() public {
        FeeOnTransferToken feeToken = new FeeOnTransferToken();
        feeToken.approve(address(distributor), 10 ether);
        address[] memory recipients = new address[](1);
        recipients[0] = alice;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 10 ether;
        vm.expectRevert(abi.encodeWithSelector(AirdropDistributor.InexactTransfer.selector, alice, 10 ether, 9.9 ether));
        distributor.airdrop(feeToken, recipients, amounts);
        assertEq(feeToken.balanceOf(alice), 0);
    }

    function testRevertsWhenAllowanceInsufficientAndTransfersNothing() public {
        token.approve(address(distributor), 1 ether);
        address[] memory recipients = new address[](2);
        recipients[0] = alice;
        recipients[1] = bob;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 1 ether;
        amounts[1] = 2 ether;
        vm.expectRevert();
        distributor.airdrop(token, recipients, amounts);
        assertEq(token.balanceOf(alice), 0);
        assertEq(token.balanceOf(bob), 0);
    }
}
