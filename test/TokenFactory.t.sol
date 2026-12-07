// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {TokenFactory} from "../src/factory/TokenFactory.sol";
import {LaunchToken} from "../src/token/LaunchToken.sol";

contract RejectNativeCurrency {
    receive() external payable {
        revert("NO_NATIVE_CURRENCY");
    }
}

contract TokenFactoryTest is Test {
    TokenFactory internal factory;
    address internal treasury = address(0xBEEF);
    address internal creator = address(0xCAFE);
    uint256 internal fee = 0.01 ether;

    function setUp() public {
        factory = new TokenFactory(address(this), payable(treasury), fee);
        vm.deal(creator, 10 ether);
    }

    function testFactoryVersionIsTwo() public view {
        assertEq(factory.FACTORY_VERSION(), 2);
    }

    function testCreateTokenMintsWholeSupplyToCreatorAndForwardsFee() public {
        vm.prank(creator);
        address tokenAddress = factory.createToken{value: fee}("Example Token", "EXT", 1_000_000, 18, fee);

        LaunchToken token = LaunchToken(tokenAddress);
        assertEq(token.name(), "Example Token");
        assertEq(token.symbol(), "EXT");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 1_000_000 ether);
        assertEq(token.balanceOf(creator), 1_000_000 ether);
        assertEq(treasury.balance, fee);
        assertTrue(factory.isLaunchToken(tokenAddress));
        assertEq(factory.tokenCount(), 1);
        assertEq(factory.tokenAt(0), tokenAddress);
    }

    function testAcceptsMaximumMetadataLengths() public {
        string memory maxName = new string(64);
        string memory maxSymbol = new string(16);
        vm.prank(creator);
        address tokenAddress = factory.createToken{value: fee}(maxName, maxSymbol, 1, 18, fee);
        LaunchToken token = LaunchToken(tokenAddress);
        assertEq(bytes(token.name()).length, 64);
        assertEq(bytes(token.symbol()).length, 16);
    }

    function testRejectsNameLongerThanMaximum() public {
        string memory longName = new string(65);
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}(longName, "EX", 1, 18, fee);
    }

    function testRejectsSymbolLongerThanMaximum() public {
        string memory longSymbol = new string(17);
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("Example", longSymbol, 1, 18, fee);
    }

    function testRevertsWithReadableErrorOnSupplyOverflow() public {
        uint256 tooLargeSupply = type(uint256).max;
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(LaunchToken.SupplyOverflow.selector, tooLargeSupply, uint8(1)));
        factory.createToken{value: fee}("Overflow", "OVF", tooLargeSupply, 1, fee);
    }

    function testSupportsZeroDecimals() public {
        vm.prank(creator);
        address tokenAddress = factory.createToken{value: fee}("Whole Token", "WHOLE", 123_456, 0, fee);
        LaunchToken token = LaunchToken(tokenAddress);
        assertEq(token.decimals(), 0);
        assertEq(token.totalSupply(), 123_456);
        assertEq(token.balanceOf(creator), 123_456);
    }

    function testSupportsSixDecimals() public {
        vm.prank(creator);
        address tokenAddress = factory.createToken{value: fee}("USD Token", "USDTX", 2_000_000, 6, fee);
        LaunchToken token = LaunchToken(tokenAddress);
        assertEq(token.decimals(), 6);
        assertEq(token.totalSupply(), 2_000_000 * 1e6);
    }

    function testRevertsOnIncorrectFee() public {
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(TokenFactory.IncorrectCreationFee.selector, fee, fee - 1));
        factory.createToken{value: fee - 1}("Example", "EX", 1000, 18, fee);
    }

    function testRevertsWhenOverpayingCreationFee() public {
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(TokenFactory.IncorrectCreationFee.selector, fee, fee + 1));
        factory.createToken{value: fee + 1}("Example", "EX", 1000, 18, fee);
    }

    function testFuzzCreateTokenRespectsMaxFee(uint96 currentFeeSeed, uint96 maxFeeSeed) public {
        uint256 feeCap = factory.MAX_CREATION_FEE();
        uint256 currentFee = uint256(currentFeeSeed) % (feeCap + 1);
        uint256 maxFee = uint256(maxFeeSeed) % (feeCap + 1);

        factory.setCreationFee(currentFee);
        vm.deal(creator, currentFee + 1 ether);
        vm.prank(creator);

        if (currentFee > maxFee) {
            vm.expectRevert(
                abi.encodeWithSelector(TokenFactory.FeeExceedsMax.selector, currentFee, maxFee)
            );
            factory.createToken{value: currentFee}("Fuzz Token", "FUZ", 1, 18, maxFee);
            assertEq(factory.tokenCount(), 0);
        } else {
            address token = factory.createToken{value: currentFee}("Fuzz Token", "FUZ", 1, 18, maxFee);
            assertTrue(factory.isLaunchToken(token));
            assertEq(treasury.balance, currentFee);
            assertEq(factory.tokenCount(), 1);
        }
    }

    function testRevertsWhenFeeIncreasesAboveUserMaximum() public {
        factory.setCreationFee(fee + 1);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(TokenFactory.FeeExceedsMax.selector, fee + 1, fee));
        factory.createToken{value: fee + 1}("Example", "EX", 1000, 18, fee);
        assertEq(factory.tokenCount(), 0);
    }

    function testRevertsWhenUserMaximumIsBelowCurrentFee() public {
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(TokenFactory.FeeExceedsMax.selector, fee, fee - 1));
        factory.createToken{value: fee}("Example", "EX", 1000, 18, fee - 1);
    }

    function testAllowsFeeDecreaseWithinUserMaximum() public {
        factory.setCreationFee(fee - 1);
        vm.prank(creator);
        address token = factory.createToken{value: fee - 1}("Example", "EX", 1000, 18, fee);
        assertTrue(factory.isLaunchToken(token));
        assertEq(treasury.balance, fee - 1);
    }

    function testRevertsOnInvalidDecimals() public {
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("Example", "EX", 1000, 19, fee);
    }

    function testRevertsOnEmptyName() public {
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("", "EX", 1000, 18, fee);
    }

    function testRevertsOnEmptySymbol() public {
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("Example", "", 1000, 18, fee);
    }

    function testRevertsOnZeroSupply() public {
        vm.prank(creator);
        vm.expectRevert(TokenFactory.InvalidTokenParameters.selector);
        factory.createToken{value: fee}("Example", "EX", 0, 18, fee);
    }

    function testRevertsWhenTreasuryRejectsFee() public {
        RejectNativeCurrency rejectingTreasury = new RejectNativeCurrency();
        TokenFactory rejectingFactory = new TokenFactory(address(this), payable(address(rejectingTreasury)), fee);
        vm.prank(creator);
        vm.expectRevert(TokenFactory.TreasuryTransferFailed.selector);
        rejectingFactory.createToken{value: fee}("Example", "EX", 1000, 18, fee);
        assertEq(rejectingFactory.tokenCount(), 0);
    }

    function testOwnerCanUpdateFeeWithinCap() public {
        factory.setCreationFee(0.2 ether);
        assertEq(factory.creationFee(), 0.2 ether);
    }

    function testNonOwnerCannotUpdateFee() public {
        vm.prank(creator);
        vm.expectRevert();
        factory.setCreationFee(0);
    }

    function testOwnerCanUpdateTreasury() public {
        address payable nextTreasury = payable(address(0x1234));
        factory.setTreasury(nextTreasury);
        assertEq(factory.treasury(), nextTreasury);
    }

    function testCannotSetTreasuryToOwner() public {
        vm.expectRevert(TokenFactory.OwnerTreasuryMustDiffer.selector);
        factory.setTreasury(payable(address(this)));
    }

    function testCannotConstructWithSameOwnerAndTreasury() public {
        vm.expectRevert(TokenFactory.OwnerTreasuryMustDiffer.selector);
        new TokenFactory(address(this), payable(address(this)), fee);
    }

    function testOwnershipTransferUsesTwoStepAcceptance() public {
        address nextOwner = address(0xABCD);
        factory.transferOwnership(nextOwner);
        assertEq(factory.owner(), address(this));
        assertEq(factory.pendingOwner(), nextOwner);

        vm.prank(creator);
        vm.expectRevert();
        factory.acceptOwnership();

        vm.prank(nextOwner);
        factory.acceptOwnership();
        assertEq(factory.owner(), nextOwner);
        assertEq(factory.pendingOwner(), address(0));
    }

    function testFuzzOwnershipAndTreasuryRemainDistinct(address proposedOwner) public {
        vm.assume(proposedOwner != address(0));
        vm.assume(proposedOwner != treasury);

        factory.transferOwnership(proposedOwner);
        vm.prank(proposedOwner);
        factory.acceptOwnership();

        assertEq(factory.owner(), proposedOwner);
        assertTrue(factory.owner() != factory.treasury());
    }

    function testFuzzTreasuryCannotBecomeOwner(address proposedTreasury) public {
        vm.assume(proposedTreasury != address(0));
        vm.assume(proposedTreasury != factory.owner());

        factory.setTreasury(payable(proposedTreasury));

        assertEq(factory.treasury(), proposedTreasury);
        assertTrue(factory.owner() != factory.treasury());
    }

    function testCannotTransferOwnershipToTreasury() public {
        factory.transferOwnership(treasury);
        vm.prank(treasury);
        vm.expectRevert(TokenFactory.OwnerTreasuryMustDiffer.selector);
        factory.acceptOwnership();
        assertEq(factory.owner(), address(this));
        assertEq(factory.pendingOwner(), treasury);
    }

    function testCannotSetZeroTreasury() public {
        vm.expectRevert(TokenFactory.InvalidAddress.selector);
        factory.setTreasury(payable(address(0)));
    }

    function testCreationFeeCannotExceedCap() public {
        uint256 aboveCap = factory.MAX_CREATION_FEE() + 1;
        vm.expectRevert(TokenFactory.InvalidFee.selector);
        factory.setCreationFee(aboveCap);
    }
}
