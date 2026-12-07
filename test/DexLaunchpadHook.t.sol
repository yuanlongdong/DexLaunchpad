// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BalanceDelta, toBalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

contract MockPoolManager {
    Currency public lastCurrency;
    address public lastRecipient;
    uint256 public lastAmount;

    function take(Currency currency, address recipient, uint256 amount) external {
        lastCurrency = currency;
        lastRecipient = recipient;
        lastAmount = amount;
    }

    function callAfterSwap(
        DexLaunchpadHook hook,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta
    ) external returns (bytes4, int128) {
        return hook.afterSwap(address(this), key, params, delta, "");
    }
}

contract DexLaunchpadHookTest is Test {
    address internal constant TREASURY = address(0xBEEF);
    address internal constant TOKEN0 = address(0x1000);
    address internal constant TOKEN1 = address(0x2000);

    MockPoolManager internal manager;
    DexLaunchpadHook internal hook;

    function setUp() public {
        manager = new MockPoolManager();
        hook = _deployMinedHook();
    }

    function testHookAddressHasOnlyRequiredPermissionBits() public view {
        assertEq(uint160(address(hook)) & 0x3fff, 0x44);
    }

    function testExactInputZeroForOneChargesActualOutput() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: true,
            amountSpecified: -100_000,
            sqrtPriceLimitX96: 0
        });

        (bytes4 selector, int128 hookDelta) = manager.callAfterSwap(
            hook, key, params, toBalanceDelta(int128(0), int128(40_000))
        );

        assertEq(selector, IHooks.afterSwap.selector);
        assertEq(hookDelta, 100);
        assertEq(Currency.unwrap(manager.lastCurrency()), TOKEN1);
        assertEq(manager.lastRecipient(), TREASURY);
        assertEq(manager.lastAmount(), 100);
    }

    function testExactInputOneForZeroChargesActualOutput() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: false,
            amountSpecified: -100_000,
            sqrtPriceLimitX96: 0
        });

        (, int128 hookDelta) = manager.callAfterSwap(
            hook, key, params, toBalanceDelta(int128(40_000), int128(0))
        );

        assertEq(hookDelta, 100);
        assertEq(Currency.unwrap(manager.lastCurrency()), TOKEN0);
        assertEq(manager.lastAmount(), 100);
    }

    function testExactOutputZeroForOneChargesActualInput() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: true,
            amountSpecified: 20_000,
            sqrtPriceLimitX96: 0
        });

        (, int128 hookDelta) = manager.callAfterSwap(
            hook, key, params, toBalanceDelta(int128(-40_000), int128(20_000))
        );

        assertEq(hookDelta, 100);
        assertEq(Currency.unwrap(manager.lastCurrency()), TOKEN0);
        assertEq(manager.lastAmount(), 100);
    }

    function testExactOutputOneForZeroChargesActualInput() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: false,
            amountSpecified: 20_000,
            sqrtPriceLimitX96: 0
        });

        (, int128 hookDelta) = manager.callAfterSwap(
            hook, key, params, toBalanceDelta(int128(20_000), int128(-40_000))
        );

        assertEq(hookDelta, 100);
        assertEq(Currency.unwrap(manager.lastCurrency()), TOKEN1);
        assertEq(manager.lastAmount(), 100);
    }

    function testTinyTradeRoundsFeeDownToZero() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: true,
            amountSpecified: -10,
            sqrtPriceLimitX96: 0
        });

        (, int128 hookDelta) = manager.callAfterSwap(
            hook, key, params, toBalanceDelta(int128(0), int128(39))
        );

        assertEq(hookDelta, 0);
        assertEq(manager.lastAmount(), 0);
    }

    function testDirectCallbackCallIsRejected() public {
        PoolKey memory key = _key();
        SwapParams memory params = SwapParams({
            zeroForOne: true,
            amountSpecified: -1,
            sqrtPriceLimitX96: 0
        });

        vm.expectRevert(DexLaunchpadHook.OnlyPoolManager.selector);
        hook.afterSwap(address(this), key, params, toBalanceDelta(int128(0), int128(100)), "");
    }

    function _key() internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(TOKEN0),
            currency1: Currency.wrap(TOKEN1),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(hook))
        });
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
