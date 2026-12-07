// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TestERC20} from "@uniswap/v4-core/src/test/TestERC20.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";
import {PositionManager} from "@uniswap/v4-periphery/src/PositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Opt-in integration test against deployed BNB Chain mainnet V4 contracts.
/// @dev Run with --fork-url $BSC_MAINNET_RPC_URL. This test never broadcasts transactions.
contract BscMainnetV4ForkTest is Test {
    address internal constant POOL_MANAGER = 0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF;
    address internal constant POSITION_MANAGER = 0x7A4a5c919aE2541AeD11041A1AEeE68f1287f95b;
    address internal constant STATE_VIEW = 0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant TREASURY = address(0xBEEF);
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant LIQUIDITY = 1e18;

    IPoolManager internal manager;
    PositionManager internal positionManager;
    PoolSwapTest internal swapRouter;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;
    DexLaunchpadHook internal hook;
    PoolKey internal key;

    function setUp() public {
        // Keep the opt-in fork test harmless in the ordinary local/CI test suite.
        if (block.chainid != 56) return;
        _assertHasCode(POOL_MANAGER, "PoolManager");
        _assertHasCode(POSITION_MANAGER, "PositionManager");
        _assertHasCode(STATE_VIEW, "StateView");
        _assertHasCode(PERMIT2, "Permit2");

        manager = IPoolManager(POOL_MANAGER);
        positionManager = PositionManager(payable(POSITION_MANAGER));
        swapRouter = new PoolSwapTest(manager);
        assertEq(_readPoolManager(POSITION_MANAGER), POOL_MANAGER, "PositionManager PoolManager mismatch");
        assertEq(_readPoolManager(STATE_VIEW), POOL_MANAGER, "StateView PoolManager mismatch");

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

        tokenA.approve(PERMIT2, type(uint256).max);
        tokenB.approve(PERMIT2, type(uint256).max);
        tokenA.approve(address(swapRouter), type(uint256).max);
        tokenB.approve(address(swapRouter), type(uint256).max);
        IAllowanceTransfer(PERMIT2).approve(
            address(tokenA), POSITION_MANAGER, type(uint160).max, type(uint48).max
        );
        IAllowanceTransfer(PERMIT2).approve(
            address(tokenB), POSITION_MANAGER, type(uint160).max, type(uint48).max
        );
    }

    function testDeployedBscV4PositionManagerMintsLpNftToCreator() public {
        if (block.chainid != 56) vm.skip(true);
        uint256 expectedTokenId = positionManager.nextTokenId();
        positionManager.initializePool(key, uint160(1 << 96));

        bytes memory actions = abi.encodePacked(
            uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR)
        );
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            int24(-600),
            int24(600),
            LIQUIDITY,
            type(uint128).max,
            type(uint128).max,
            address(this),
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);

        positionManager.modifyLiquidities(
            abi.encode(actions, params), block.timestamp + 1 hours
        );

        assertEq(IERC721(POSITION_MANAGER).ownerOf(expectedTokenId), address(this), "creator must own LP NFT");
        assertEq(tokenA.balanceOf(POSITION_MANAGER), 0, "PositionManager must not custody token A");
        assertEq(tokenB.balanceOf(POSITION_MANAGER), 0, "PositionManager must not custody token B");
    }

    function testDeployedBscV4HookCollectsExactInputFeeBothDirections() public {
        if (block.chainid != 56) vm.skip(true);
        positionManager.initializePool(key, uint160(1 << 96));
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(key, int24(-600), int24(600), LIQUIDITY, type(uint128).max, type(uint128).max, address(this), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 hours);
        _assertExactInputFee(true);
        _assertExactInputFee(false);
    }

    function testDeployedBscV4HookCollectsExactOutputFeeBothDirections() public {
        if (block.chainid != 56) vm.skip(true);
        positionManager.initializePool(key, uint160(1 << 96));
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(key, int24(-600), int24(600), LIQUIDITY, type(uint128).max, type(uint128).max, address(this), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1);
        positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 hours);
        _assertExactOutputFee(true);
        _assertExactOutputFee(false);
    }

    function _assertExactOutputFee(bool zeroForOne) internal {
        Currency inputCurrency = zeroForOne ? key.currency0 : key.currency1;
        uint256 treasuryBefore = inputCurrency.balanceOf(TREASURY);
        BalanceDelta result = swapRouter.swap(key, SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: int256(1e14),
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        }), PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}), "");
        uint256 fee = inputCurrency.balanceOf(TREASURY) - treasuryBefore;
        int128 inputDelta = zeroForOne ? result.amount0() : result.amount1();
        assertLt(inputDelta, 0, "trader must pay input");
        uint256 totalInput = uint256(uint128(-inputDelta));
        assertGt(fee, 0, "treasury must receive platform fee");
        assertEq(fee, ((totalInput - fee) * 25) / 10_000, "platform fee must be 25 bps of gross pool input");
    }

    function _assertExactInputFee(bool zeroForOne) internal {
        Currency outputCurrency = zeroForOne ? key.currency1 : key.currency0;
        uint256 treasuryBefore = outputCurrency.balanceOf(TREASURY);
        BalanceDelta result = swapRouter.swap(key, SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: -int256(1e15),
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        }), PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}), "");
        uint256 fee = outputCurrency.balanceOf(TREASURY) - treasuryBefore;
        int128 netOutput = zeroForOne ? result.amount1() : result.amount0();
        assertGt(netOutput, 0, "swap must return output");
        assertGt(fee, 0, "treasury must receive platform fee");
        assertEq(fee, ((uint256(uint128(netOutput)) + fee) * 25) / 10_000, "platform fee must be 25 bps of gross output");
    }
    function _readPoolManager(address target) internal view returns (address value) {
        (bool ok, bytes memory result) = target.staticcall(abi.encodeWithSignature("poolManager()"));
        require(ok && result.length >= 32, "poolManager() getter unavailable");
        value = abi.decode(result, (address));
    }

    function _assertHasCode(address target, string memory label) internal view {
        require(target.code.length > 0, string.concat(label, " has no bytecode at configured address"));
    }

    function _deployMinedHook() internal returns (DexLaunchpadHook deployed) {
        bytes memory initCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(manager, TREASURY)
        );
        bytes32 initCodeHash = keccak256(initCode);
        for (uint256 i; i < 1_000_000; ++i) {
            bytes32 salt = bytes32(i);
            address predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)
            ))));
            if ((uint160(predicted) & 0x3fff) == 0x44) {
                deployed = new DexLaunchpadHook{salt: salt}(manager, TREASURY);
                assertEq(address(deployed), predicted);
                return deployed;
            }
        }
        revert("CREATE2_SALT_NOT_FOUND");
    }
}
