// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";

/// @title DexLaunchpadHook
/// @notice Collects a 25 bps platform fee from the unspecified currency of every swap.
/// @dev The deployment address MUST have exactly AFTER_SWAP_FLAG and
///      AFTER_SWAP_RETURNS_DELTA_FLAG enabled (low 14 bits 0x0044).
///      Deploy through the CREATE2 salt-mining script, never with a normal CREATE.
contract DexLaunchpadHook is IHooks {
    using SafeCast for uint256;
    using SafeCast for uint256;

    uint256 public constant PLATFORM_FEE_BPS = 25;
    uint256 private constant BPS_DENOMINATOR = 10_000;

    IPoolManager public immutable poolManager;
    address public immutable treasury;

    error OnlyPoolManager();
    error InvalidAddress();
    error InvalidSwapDelta();
    error FeeExceedsInt128();

    event PlatformFeeCollected(
        address indexed token,
        address indexed treasury,
        uint256 amount,
        bool exactInput,
        bool zeroForOne
    );

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert OnlyPoolManager();
        _;
    }

    constructor(IPoolManager poolManager_, address treasury_) {
        if (address(poolManager_) == address(0) || treasury_ == address(0)) {
            revert InvalidAddress();
        }
        poolManager = poolManager_;
        treasury = treasury_;

        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: false,
                afterInitialize: false,
                beforeAddLiquidity: false,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: false,
                afterSwap: true,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: true,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    function getHookPermissions() external pure returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: false,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: true,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function beforeInitialize(address, PoolKey calldata, uint160) external pure returns (bytes4) {
        revert OnlyPoolManager();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert OnlyPoolManager();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external pure returns (bytes4)
    {
        revert OnlyPoolManager();
    }

    function afterAddLiquidity(
        address, PoolKey calldata, ModifyLiquidityParams calldata, BalanceDelta, BalanceDelta, bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert OnlyPoolManager();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external pure returns (bytes4)
    {
        revert OnlyPoolManager();
    }

    function afterRemoveLiquidity(
        address, PoolKey calldata, ModifyLiquidityParams calldata, BalanceDelta, BalanceDelta, bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert OnlyPoolManager();
    }

    function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
        external pure returns (bytes4, BeforeSwapDelta, uint24)
    {
        revert OnlyPoolManager();
    }

    /// @dev In v4, the afterSwap return delta is denominated in the unspecified currency:
    ///      output currency for exact-input, input currency for exact-output.
    function afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, int128) {
        bool exactInput = params.amountSpecified < 0;

        Currency feeCurrency;
        int256 feeBase;
        if (exactInput) {
            // Exact-input: charge on the actual output amount.
            feeCurrency = params.zeroForOne ? key.currency1 : key.currency0;
            feeBase = params.zeroForOne ? int256(delta.amount1()) : int256(delta.amount0());
        } else {
            // Exact-output: charge on the actual input amount.
            feeCurrency = params.zeroForOne ? key.currency0 : key.currency1;
            feeBase = params.zeroForOne ? -int256(delta.amount0()) : -int256(delta.amount1());
        }

        if (feeBase <= 0) revert InvalidSwapDelta();
        uint256 fee = (uint256(feeBase) * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
        if (fee == 0) return (IHooks.afterSwap.selector, 0);
        if (fee > uint256(uint128(type(int128).max))) revert FeeExceedsInt128();

        // The hook's positive return delta is settled by taking the same amount
        // from PoolManager to treasury while the manager is unlocked.
        poolManager.take(feeCurrency, treasury, fee);

        emit PlatformFeeCollected(
            Currency.unwrap(feeCurrency), treasury, fee, exactInput, params.zeroForOne
        );
        return (IHooks.afterSwap.selector, fee.toInt128());
    }
    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external pure returns (bytes4)
    {
        revert OnlyPoolManager();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external pure returns (bytes4)
    {
        revert OnlyPoolManager();
    }

}
