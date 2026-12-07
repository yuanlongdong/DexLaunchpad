// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {TestERC20} from "@uniswap/v4-core/src/test/TestERC20.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Integration tests against the real Uniswap v4 PoolManager implementation.
contract DexLaunchpadHookPoolManagerTest is Test {
    address internal constant TREASURY = address(0xBEEF);
    uint256 internal constant TOKEN_SUPPLY = 1e27;
    uint256 internal constant LIQUIDITY = 1e18;
    uint256 internal constant SWAP_AMOUNT = 1e15;

    PoolManager internal manager;
    PoolModifyLiquidityTest internal liquidityRouter;
    PoolSwapTest internal swapRouter;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;
    DexLaunchpadHook internal hook;
    PoolKey internal key;

    function setUp() public {
        manager = new PoolManager(address(this));
        liquidityRouter = new PoolModifyLiquidityTest(IPoolManager(address(manager)));
        swapRouter = new PoolSwapTest(IPoolManager(address(manager)));

        tokenA = new TestERC20(TOKEN_SUPPLY);
        tokenB = new TestERC20(TOKEN_SUPPLY);
        hook = _deployMinedHook();

        address a = address(tokenA);
        address b = address(tokenB);
        (Currency currency0, Currency currency1) =
            a < b ? (Currency.wrap(a), Currency.wrap(b)) : (Currency.wrap(b), Currency.wrap(a));

        key = PoolKey({
            currency0: currency0,
            currency1: currency1,
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(hook))
        });

        manager.initialize(key, uint160(1 << 96));

        tokenA.approve(address(liquidityRouter), type(uint256).max);
        tokenB.approve(address(liquidityRouter), type(uint256).max);
        tokenA.approve(address(swapRouter), type(uint256).max);
        tokenB.approve(address(swapRouter), type(uint256).max);

        liquidityRouter.modifyLiquidity(
            key,
            ModifyLiquidityParams({
                tickLower: -600,
                tickUpper: 600,
                liquidityDelta: int256(LIQUIDITY),
                salt: bytes32(uint256(1))
            }),
            ""
        );
    }

    function testRealPoolManagerExactInputZeroForOnePaysTreasury() public {
        _assertExactInputFee(true);
    }

    function testRealPoolManagerExactInputOneForZeroPaysTreasury() public {
        _assertExactInputFee(false);
    }

    function testRealPoolManagerExactOutputZeroForOnePaysTreasury() public {
        _assertExactOutputFee(true);
    }

    function testRealPoolManagerExactOutputOneForZeroPaysTreasury() public {
        _assertExactOutputFee(false);
    }

    function testRealPoolManagerPartialExactInputChargesOnlyActualOutputZeroForOne() public {
        _assertPartialExactInput(true);
    }

    function testRealPoolManagerPartialExactInputChargesOnlyActualOutputOneForZero() public {
        _assertPartialExactInput(false);
    }

    function _assertPartialExactInput(bool zeroForOne) internal {
        Currency outputCurrency = zeroForOne ? key.currency1 : key.currency0;
        uint256 treasuryBefore = outputCurrency.balanceOf(TREASURY);
        int24 limitTick = zeroForOne ? int24(-1) : int24(1);
        uint256 requestedInput = 1e22;

        BalanceDelta result = swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(requestedInput),
                sqrtPriceLimitX96: TickMath.getSqrtPriceAtTick(limitTick)
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        uint256 fee = outputCurrency.balanceOf(TREASURY) - treasuryBefore;
        int128 actualInputDelta = zeroForOne ? result.amount0() : result.amount1();
        int128 netOutput = zeroForOne ? result.amount1() : result.amount0();

        assertLt(actualInputDelta, 0, "trader must pay input");
        assertLt(uint256(uint128(-actualInputDelta)), requestedInput, "swap must be partially filled");
        assertGt(netOutput, 0, "partial swap must return output");
        assertGt(fee, 0, "treasury must receive fee");

        uint256 grossOutput = uint256(uint128(netOutput)) + fee;
        assertEq(fee, (grossOutput * 25) / 10_000, "fee must use actual partial output");
    }

    function _assertExactInputFee(bool zeroForOne) internal {
        Currency outputCurrency = zeroForOne ? key.currency1 : key.currency0;
        uint256 treasuryBefore = outputCurrency.balanceOf(TREASURY);

        BalanceDelta result = swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(SWAP_AMOUNT),
                sqrtPriceLimitX96: zeroForOne
                    ? TickMath.MIN_SQRT_PRICE + 1
                    : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        uint256 fee = outputCurrency.balanceOf(TREASURY) - treasuryBefore;
        int128 netOutput = zeroForOne ? result.amount1() : result.amount0();
        assertGt(netOutput, 0, "swap must return output");
        assertGt(fee, 0, "treasury must receive fee");
        uint256 grossOutput = uint256(uint128(netOutput)) + fee;
        assertEq(fee, (grossOutput * 25) / 10_000, "fee must be 25 bps of actual output");
    }

    function _assertExactOutputFee(bool zeroForOne) internal {
        Currency inputCurrency = zeroForOne ? key.currency0 : key.currency1;
        uint256 treasuryBefore = inputCurrency.balanceOf(TREASURY);

        BalanceDelta result = swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: int256(SWAP_AMOUNT / 10),
                sqrtPriceLimitX96: zeroForOne
                    ? TickMath.MIN_SQRT_PRICE + 1
                    : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        uint256 fee = inputCurrency.balanceOf(TREASURY) - treasuryBefore;
        int128 inputDelta = zeroForOne ? result.amount0() : result.amount1();
        assertLt(inputDelta, 0, "trader must pay input");
        uint256 totalInput = uint256(uint128(-inputDelta));
        assertGt(fee, 0, "treasury must receive fee");
        assertEq(fee, ((totalInput - fee) * 25) / 10_000, "fee must be 25 bps of actual input");
    }

    function _deployMinedHook() internal returns (DexLaunchpadHook deployed) {
        bytes memory initCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(IPoolManager(address(manager)), TREASURY)
        );
        bytes32 initCodeHash = keccak256(initCode);

        for (uint256 i; i < 1_000_000; ++i) {
            bytes32 salt = bytes32(i);
            address predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)
            ))));
            if ((uint160(predicted) & 0x3fff) == 0x44) {
                deployed = new DexLaunchpadHook{salt: salt}(
                    IPoolManager(address(manager)), TREASURY
                );
                assertEq(address(deployed), predicted);
                return deployed;
            }
        }
        revert("CREATE2_SALT_NOT_FOUND");
    }
}
