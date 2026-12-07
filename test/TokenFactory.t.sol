// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {TokenFactory} from "../src/factory/TokenFactory.sol";
import {LaunchToken} from "../src/token/LaunchToken.sol";

contract TokenFactoryTest is Test {
    TokenFactory internal factory;
    address internal treasury = address(0xBEEF);
    address internal creator = address(0xCAFE);
    uint256 internal fee = 0.01 ether;

    function setUp() public {
        factory = new TokenFactory(address(this), payable(treasury), fee);
        vm.deal(creator, 10 ether);
    }

    function testCreateTokenMintsWholeSupplyToCreatorAndForwardsFee() public {
        vm.prank(creator);
        address tokenAddress = factory.createToken{value: fee}(
            "Example Token", "EXT", 1_000_000, 18
        );

        LaunchToken token = LaunchToken(tokenAddress);
        assertEq(token.name(), "Example Token");
        assertEq(token.symbol(), "EXT");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 1_000_000 ether);
        assertEq(token.balanceOf(creator), 1_000_000 ether);
        assertEq(treasury.balance, fee);
        assertTrue(factory.isLaunchToken(tokenAddress));
        assertEq(factory.tokenCount(), 1);
    }

    function testRevertsOnIncorrectFee() public {
        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(
                TokenFactory.IncorrectCreationFee.selector, fee, fee - 1
            )
        );
        factory.createToken{value: fee - 1}("Example", "EX", 1000, 18);
    }

    function testRevertsOnInvalidDecimals() public {
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("Example", "EX", 1000, 19);
    }

    function testOwnerCanUpdateFeeWithinCap() public {
        factory.setCreationFee(0.2 ether);
        assertEq(factory.creationFee(), 0.2 ether);
    }
}
