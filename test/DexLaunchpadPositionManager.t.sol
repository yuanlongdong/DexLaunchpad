// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {TestERC20} from "@uniswap/v4-core/src/test/TestERC20.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";
import {PositionManager} from "@uniswap/v4-periphery/src/PositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";
import {IPositionDescriptor} from "@uniswap/v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IWETH9} from "@uniswap/v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {MockPermit2} from "./mocks/MockPermit2.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

contract TestPositionDescriptor is IPositionDescriptor {
    function tokenURI(IPositionManager, uint256) external pure returns (string memory) { return ""; }
    function flipRatio(address, address) external pure returns (bool) { return false; }
    function currencyRatioPriority(address) external pure returns (int256) { return 0; }
    function wrappedNative() external pure returns (address) { return address(0); }
    function nativeCurrencyLabel() external pure returns (string memory) { return "BNB"; }
    function poolManager() external pure returns (IPoolManager) { return IPoolManager(address(0)); }
}

/// @notice The creator must own the Position NFT; platform contracts must not custody LP tokens.
contract DexLaunchpadPositionManagerTest is Test {
    using CurrencyLibrary for Currency;
    address internal constant TREASURY = address(0xBEEF);
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant LIQUIDITY = 1e18;

    PoolManager internal poolManager;
    MockPermit2 internal permit2;
    PositionManager internal positionManager;
    PoolSwapTest internal swapRouter;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;
    DexLaunchpadHook internal hook;
    PoolKey internal key;

    function setUp() public {
        poolManager = new PoolManager(address(this));
        permit2 = new MockPermit2();
        positionManager = new PositionManager(
            IPoolManager(address(poolManager)),
            IAllowanceTransfer(address(permit2)),
            50_000,
            IPositionDescriptor(address(new TestPositionDescriptor())),
            IWETH9(address(0))
        );

        tokenA = new TestERC20(SUPPLY);
        tokenB = new TestERC20(SUPPLY);
        hook = _deployMinedHook();

        (Currency currency0, Currency currency1) = address(tokenA) < address(tokenB)
            ? (Currency.wrap(address(tokenA)), Currency.wrap(address(tokenB)))
            : (Currency.wrap(address(tokenB)), Currency.wrap(address(tokenA)));

        key = PoolKey({
            currency0: currency0,
            currency1: currency1,
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(hook))
        });

        positionManager.initializePool(key, uint160(1 << 96));
        swapRouter = new PoolSwapTest(IPoolManager(address(poolManager)));
        tokenA.approve(address(swapRouter), type(uint256).max);
        tokenB.approve(address(swapRouter), type(uint256).max);

        tokenA.approve(address(permit2), type(uint256).max);
        tokenB.approve(address(permit2), type(uint256).max);
        permit2.approve(address(tokenA), address(positionManager), type(uint160).max, type(uint48).max);
        permit2.approve(address(tokenB), address(positionManager), type(uint160).max, type(uint48).max);
    }

    function testMintPositionNFTDirectlyToCreatorWithoutCustody() public {
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, int24(-600), int24(600), LIQUIDITY,
            type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);

        uint256 tokenABefore = tokenA.balanceOf(address(this));
        uint256 tokenBBefore = tokenB.balanceOf(address(this));
        uint256 treasury0Before = key.currency0.balanceOf(TREASURY);
        uint256 treasury1Before = key.currency1.balanceOf(TREASURY);

        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 days);

        assertEq(IERC721(address(positionManager)).ownerOf(1), address(this), "creator must own LP NFT");
        assertEq(positionManager.nextTokenId(), 2, "one position NFT must be minted");
        assertEq(tokenA.balanceOf(address(positionManager)), 0, "platform must not custody token A");
        assertEq(tokenB.balanceOf(address(positionManager)), 0, "platform must not custody token B");
        assertLt(tokenA.balanceOf(address(this)), tokenABefore, "creator supplies token A");
        assertLt(tokenB.balanceOf(address(this)), tokenBBefore, "creator supplies token B");
        assertEq(key.currency0.balanceOf(TREASURY), treasury0Before, "liquidity creation has no swap fee");
        assertEq(key.currency1.balanceOf(TREASURY), treasury1Before, "liquidity creation has no swap fee");
    }


    function testDecreaseLiquidityReturnsPrincipalToCreatorAndKeepsNFT() public {
        uint256 tokenABefore = tokenA.balanceOf(address(this));
        uint256 tokenBBefore = tokenB.balanceOf(address(this));

        bytes memory mintActions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory mintParams = new bytes[](2);
        mintParams[0] = abi.encode(
            key, int24(-600), int24(600), LIQUIDITY,
            type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        mintParams[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(mintActions, mintParams), block.timestamp + 1 days);

        uint256 tokenId = 1;
        uint128 liquidity = positionManager.getPositionLiquidity(tokenId);
        assertGt(liquidity, 0, "position must have liquidity");

        bytes memory exitActions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory exitParams = new bytes[](2);
        exitParams[0] = abi.encode(
            tokenId, uint256(liquidity), uint128(0), uint128(0), bytes("")
        );
        exitParams[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(exitActions, exitParams), block.timestamp + 1 days);

        assertEq(positionManager.getPositionLiquidity(tokenId), 0, "all liquidity must be removed");
        assertEq(IERC721(address(positionManager)).ownerOf(tokenId), address(this), "creator keeps the empty NFT");
        assertLe(tokenA.balanceOf(address(this)), tokenABefore, "token A balance cannot exceed pre-mint balance");
        assertGe(tokenA.balanceOf(address(this)), tokenABefore - 1, "token A principal returned (at most 1 wei rounding)");
        assertLe(tokenB.balanceOf(address(this)), tokenBBefore, "token B balance cannot exceed pre-mint balance");
        assertGe(tokenB.balanceOf(address(this)), tokenBBefore - 1, "token B principal returned (at most 1 wei rounding)");
        assertEq(tokenA.balanceOf(address(positionManager)), 0, "PositionManager must not custody token A");
        assertEq(tokenB.balanceOf(address(positionManager)), 0, "PositionManager must not custody token B");
    }


    function testZeroLiquidityDecreaseKeepsLPPositionAndNFT() public {
        bytes memory mintActions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory mintParams = new bytes[](2);
        mintParams[0] = abi.encode(
            key, int24(-600), int24(600), LIQUIDITY,
            type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        mintParams[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(mintActions, mintParams), block.timestamp + 1 days);

        uint128 liquidityBefore = positionManager.getPositionLiquidity(1);

        // Execute a real exact-input swap. The Hook fee is taken from output currency,
        // while the pool's LP swap fee accrues separately in the input currency.
        Currency inputCurrency = key.currency0;
        Currency outputCurrency = key.currency1;
        uint256 treasuryOutputBefore = outputCurrency.balanceOf(TREASURY);
        BalanceDelta swapDelta = swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: true,
                amountSpecified: -int256(1e15),
                sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        uint256 platformFee = outputCurrency.balanceOf(TREASURY) - treasuryOutputBefore;
        uint256 netOutput = uint256(uint128(swapDelta.amount1()));
        assertGt(platformFee, 0, "treasury must receive the Hook platform fee");
        assertEq(
            platformFee,
            ((netOutput + platformFee) * 25) / 10_000,
            "zeroForOne platform fee must equal 25 bps of gross output"
        );

        // Reverse direction: exact-input oneForZero must charge currency0 output,
        // while LP fees accrue in currency1 input.
        Currency reverseInputCurrency = key.currency1;
        Currency reverseOutputCurrency = key.currency0;
        uint256 treasuryReverseBefore = reverseOutputCurrency.balanceOf(TREASURY);
        BalanceDelta reverseSwapDelta = swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: false,
                amountSpecified: -int256(1e15),
                sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        uint256 reversePlatformFee = reverseOutputCurrency.balanceOf(TREASURY) - treasuryReverseBefore;
        uint256 reverseNetOutput = uint256(uint128(reverseSwapDelta.amount0()));
        assertGt(reversePlatformFee, 0, "oneForZero treasury must receive platform fee");
        assertEq(
            reversePlatformFee,
            ((reverseNetOutput + reversePlatformFee) * 25) / 10_000,
            "oneForZero platform fee must equal 25 bps of gross output"
        );

        uint256 inputBeforeCollect = inputCurrency.balanceOf(address(this));
        uint256 reverseInputBeforeCollect = reverseInputCurrency.balanceOf(address(this));
        uint256 treasury0BeforeCollect = key.currency0.balanceOf(TREASURY);
        uint256 treasury1BeforeCollect = key.currency1.balanceOf(TREASURY);

        bytes memory collectActions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory collectParams = new bytes[](2);
        collectParams[0] = abi.encode(uint256(1), uint256(0), uint128(0), uint128(0), bytes(""));
        collectParams[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(collectActions, collectParams), block.timestamp + 1 days);

        assertEq(positionManager.getPositionLiquidity(1), liquidityBefore, "zero-liquidity decrease must not reduce LP");
        assertEq(IERC721(address(positionManager)).ownerOf(1), address(this), "creator retains LP NFT");
        uint256 inputFeesCollected = inputCurrency.balanceOf(address(this)) - inputBeforeCollect;
        uint256 reverseInputFeesCollected =
            reverseInputCurrency.balanceOf(address(this)) - reverseInputBeforeCollect;
        assertGt(inputFeesCollected, 0, "zeroForOne LP fee must accrue in currency0 input");
        assertGt(reverseInputFeesCollected, 0, "oneForZero LP fee must accrue in currency1 input");
        // Each currency is an input in one direction and an output in the other.
        // Therefore both currencies can legitimately contain LP fees after both swaps.
        assertEq(
            key.currency0.balanceOf(TREASURY),
            treasury0BeforeCollect,
            "LP fee collection must not change treasury currency0 platform fees"
        );
        assertEq(
            key.currency1.balanceOf(TREASURY),
            treasury1BeforeCollect,
            "LP fee collection must not change treasury currency1 platform fees"
        );
        assertEq(
            positionManager.getPositionLiquidity(1),
            liquidityBefore,
            "fee collection must preserve all LP liquidity"
        );
        assertEq(tokenA.balanceOf(address(positionManager)), 0, "PositionManager must not custody token A");
        assertEq(tokenB.balanceOf(address(positionManager)), 0, "PositionManager must not custody token B");
    }


    function testPartialDecreaseReturnsAssetsAndPreservesRemainingLiquidity() public {
        bytes memory mintActions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory mintParams = new bytes[](2);
        mintParams[0] = abi.encode(
            key, int24(-600), int24(600), LIQUIDITY,
            type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        mintParams[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(mintActions, mintParams), block.timestamp + 1 days);

        uint128 liquidityBefore = positionManager.getPositionLiquidity(1);
        uint256 remove = uint256(liquidityBefore) / 2;
        uint256 tokenABefore = tokenA.balanceOf(address(this));
        uint256 tokenBBefore = tokenB.balanceOf(address(this));

        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(uint256(1), remove, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 days);

        assertEq(
            positionManager.getPositionLiquidity(1),
            uint256(liquidityBefore) - remove,
            "remaining LP liquidity must equal original less withdrawn amount"
        );
        assertEq(IERC721(address(positionManager)).ownerOf(1), address(this), "creator retains LP NFT");
        assertGt(tokenA.balanceOf(address(this)) + tokenB.balanceOf(address(this)),
            tokenABefore + tokenBBefore, "withdrawn principal must return to creator");
        assertEq(tokenA.balanceOf(address(positionManager)), 0, "PositionManager must not custody token A");
        assertEq(tokenB.balanceOf(address(positionManager)), 0, "PositionManager must not custody token B");
    }

    function testCompleteLpLifecycleCollectFeesPartialAndFullWithdraw() public {
        // 1. Mint an LP position directly to the creator.
        bytes memory mintActions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory mintParams = new bytes[](2);
        mintParams[0] = abi.encode(
            key, int24(-600), int24(600), LIQUIDITY,
            type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        mintParams[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(mintActions, mintParams), block.timestamp + 1 days);

        uint256 tokenId = 1;
        uint128 initialLiquidity = positionManager.getPositionLiquidity(tokenId);
        assertGt(initialLiquidity, 0, "mint must create nonzero liquidity");
        assertEq(IERC721(address(positionManager)).ownerOf(tokenId), address(this), "creator owns NFT");

        // 2. Trade in both directions to accrue LP fees and platform fees.
        uint256 treasury0Before = key.currency0.balanceOf(TREASURY);
        uint256 treasury1Before = key.currency1.balanceOf(TREASURY);
        swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: true,
                amountSpecified: -int256(1e15),
                sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: false,
                amountSpecified: -int256(1e15),
                sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        assertGt(key.currency0.balanceOf(TREASURY), treasury0Before, "currency0 platform fee collected");
        assertGt(key.currency1.balanceOf(TREASURY), treasury1Before, "currency1 platform fee collected");

        // 3. Collect accrued LP fees without changing liquidity or treasury fees.
        uint256 creator0BeforeFees = key.currency0.balanceOf(address(this));
        uint256 creator1BeforeFees = key.currency1.balanceOf(address(this));
        uint256 treasury0BeforeCollect = key.currency0.balanceOf(TREASURY);
        uint256 treasury1BeforeCollect = key.currency1.balanceOf(TREASURY);
        bytes memory collectActions =
            abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory collectParams = new bytes[](2);
        collectParams[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
        collectParams[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(collectActions, collectParams), block.timestamp + 1 days);

        assertGt(key.currency0.balanceOf(address(this)), creator0BeforeFees, "creator collects currency0 LP fees");
        assertGt(key.currency1.balanceOf(address(this)), creator1BeforeFees, "creator collects currency1 LP fees");
        assertEq(positionManager.getPositionLiquidity(tokenId), initialLiquidity, "fee collection preserves liquidity");
        assertEq(key.currency0.balanceOf(TREASURY), treasury0BeforeCollect, "collect does not alter treasury currency0");
        assertEq(key.currency1.balanceOf(TREASURY), treasury1BeforeCollect, "collect does not alter treasury currency1");

        // 4. Withdraw half of the remaining liquidity.
        uint256 halfLiquidity = uint256(initialLiquidity) / 2;
        uint256 creator0BeforePartial = key.currency0.balanceOf(address(this));
        uint256 creator1BeforePartial = key.currency1.balanceOf(address(this));
        bytes memory withdrawActions =
            abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory partialParams = new bytes[](2);
        partialParams[0] = abi.encode(tokenId, halfLiquidity, uint128(0), uint128(0), bytes(""));
        partialParams[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(withdrawActions, partialParams), block.timestamp + 1 days);

        uint128 remainingLiquidity = positionManager.getPositionLiquidity(tokenId);
        assertEq(remainingLiquidity, uint256(initialLiquidity) - halfLiquidity, "half liquidity remains");
        assertGt(key.currency0.balanceOf(address(this)), creator0BeforePartial, "partial withdrawal returns currency0");
        assertGt(key.currency1.balanceOf(address(this)), creator1BeforePartial, "partial withdrawal returns currency1");
        assertEq(IERC721(address(positionManager)).ownerOf(tokenId), address(this), "creator keeps NFT after partial exit");

        // 5. Withdraw everything left; the empty NFT remains owned by the creator.
        uint256 creator0BeforeFinal = key.currency0.balanceOf(address(this));
        uint256 creator1BeforeFinal = key.currency1.balanceOf(address(this));
        bytes[] memory finalParams = new bytes[](2);
        finalParams[0] = abi.encode(tokenId, uint256(remainingLiquidity), uint128(0), uint128(0), bytes(""));
        finalParams[1] = abi.encode(key.currency0, key.currency1, address(this));
        positionManager.modifyLiquidities(abi.encode(withdrawActions, finalParams), block.timestamp + 1 days);

        assertEq(positionManager.getPositionLiquidity(tokenId), 0, "all liquidity withdrawn");
        assertGt(key.currency0.balanceOf(address(this)), creator0BeforeFinal, "final exit returns currency0");
        assertGt(key.currency1.balanceOf(address(this)), creator1BeforeFinal, "final exit returns currency1");
        assertEq(IERC721(address(positionManager)).ownerOf(tokenId), address(this), "creator retains empty NFT");
        assertEq(tokenA.balanceOf(address(positionManager)), 0, "PositionManager holds no token A");
        assertEq(tokenB.balanceOf(address(positionManager)), 0, "PositionManager holds no token B");
    }

    function _deployMinedHook() internal returns (DexLaunchpadHook deployed) {
        bytes memory initCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(IPoolManager(address(poolManager)), TREASURY)
        );
        bytes32 initCodeHash = keccak256(initCode);
        for (uint256 i; i < 1_000_000; ++i) {
            bytes32 salt = bytes32(i);
            address predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)
            ))));
            if ((uint160(predicted) & 0x3fff) == 0x44) {
                deployed = new DexLaunchpadHook{salt: salt}(IPoolManager(address(poolManager)), TREASURY);
                assertEq(address(deployed), predicted);
                return deployed;
            }
        }
        revert("CREATE2_SALT_NOT_FOUND");
    }
}
