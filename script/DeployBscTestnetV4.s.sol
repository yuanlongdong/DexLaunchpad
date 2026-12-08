// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateView} from "@uniswap/v4-periphery/src/lens/StateView.sol";
import {PositionDescriptor} from "@uniswap/v4-periphery/src/PositionDescriptor.sol";
import {PositionManager} from "@uniswap/v4-periphery/src/PositionManager.sol";
import {IPositionDescriptor} from "@uniswap/v4-periphery/src/interfaces/IPositionDescriptor.sol";
import {IWETH9} from "@uniswap/v4-periphery/src/interfaces/external/IWETH9.sol";
import {IAllowanceTransfer} from "permit2/src/interfaces/IAllowanceTransfer.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";

/// @notice Deploys an isolated Uniswap v4 stack and the DexLaunchpad fee Hook on BSC Testnet.
/// @dev This is a testnet-only script. It never uses BSC mainnet addresses.
///      Required environment: PRIVATE_KEY, V4_OWNER, TREASURY.
///      The canonical Permit2 address is accepted only if runtime code exists on chain 97.
///      Native BNB pools are intentionally unsupported in this first testnet stack; ERC20/ERC20 only.
contract DeployBscTestnetV4 is Script {
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    uint160 internal constant HOOK_MASK = (1 << 14) - 1;
    uint160 internal constant REQUIRED_FLAGS = (1 << 6) | (1 << 2);
    uint256 internal constant MAX_SALT_SEARCH = 1_000_000;
    uint256 internal constant UNSUBSCRIBE_GAS_LIMIT = 50_000;

    error WrongChain(uint256 actualChainId);
    error MissingPermit2(address permit2);
    error InvalidConfiguration();
    error HookSaltNotFound();

    function run()
        external
        returns (
            address poolManagerAddress,
            address stateViewAddress,
            address positionDescriptorAddress,
            address positionManagerAddress,
            address hookAddress
        )
    {
        if (block.chainid != 97) revert WrongChain(block.chainid);

        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        address owner = vm.envAddress("V4_OWNER");
        address treasury = vm.envAddress("TREASURY");

        if (owner == address(0) || treasury == address(0) || owner == treasury) {
            revert InvalidConfiguration();
        }
        if (PERMIT2.code.length == 0) revert MissingPermit2(PERMIT2);

        bytes memory hookInitCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(IPoolManager(address(0)), treasury)
        );
        // The actual Hook init code hash is calculated after PoolManager deployment.

        vm.startBroadcast(privateKey);

        PoolManager poolManager = new PoolManager(owner);
        StateView stateView = new StateView(IPoolManager(address(poolManager)));
        PositionDescriptor descriptor = new PositionDescriptor(
            IPoolManager(address(poolManager)),
            address(0),
            bytes32("BNB")
        );
        PositionManager positionManager = new PositionManager(
            IPoolManager(address(poolManager)),
            IAllowanceTransfer(PERMIT2),
            UNSUBSCRIBE_GAS_LIMIT,
            IPositionDescriptor(address(descriptor)),
            IWETH9(address(0))
        );

        bytes memory initCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(IPoolManager(address(poolManager)), treasury)
        );
        bytes32 initCodeHash = keccak256(initCode);
        (bytes32 salt, address predictedHook) = _mineSalt(deployer, initCodeHash);

        DexLaunchpadHook hook = new DexLaunchpadHook{salt: salt}(
            IPoolManager(address(poolManager)),
            treasury
        );

        vm.stopBroadcast();

        require(address(hook) == predictedHook, "HOOK_ADDRESS_MISMATCH");
        require((uint160(address(hook)) & HOOK_MASK) == REQUIRED_FLAGS, "HOOK_FLAGS_MISMATCH");
        require(address(hook.poolManager()) == address(poolManager), "HOOK_POOL_MANAGER_MISMATCH");
        require(address(positionManager.poolManager()) == address(poolManager), "POSM_POOL_MANAGER_MISMATCH");

        poolManagerAddress = address(poolManager);
        stateViewAddress = address(stateView);
        positionDescriptorAddress = address(descriptor);
        positionManagerAddress = address(positionManager);
        hookAddress = address(hook);

        console2.log("BSC Testnet chainId:", block.chainid);
        console2.log("Deployer:", deployer);
        console2.log("V4 Owner:", owner);
        console2.log("Treasury:", treasury);
        console2.log("Permit2:", PERMIT2);
        console2.log("PoolManager:", poolManagerAddress);
        console2.log("StateView:", stateViewAddress);
        console2.log("PositionDescriptor:", positionDescriptorAddress);
        console2.log("PositionManager:", positionManagerAddress);
        console2.log("DexLaunchpadHook:", hookAddress);
        console2.log("Hook salt:");
        console2.logBytes32(salt);
    }

    function _mineSalt(address deployer, bytes32 initCodeHash)
        internal
        pure
        returns (bytes32 salt, address predicted)
    {
        for (uint256 i; i < MAX_SALT_SEARCH; ++i) {
            salt = bytes32(i);
            predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)
            ))));
            if ((uint160(predicted) & HOOK_MASK) == REQUIRED_FLAGS) return (salt, predicted);
        }
        revert HookSaltNotFound();
    }
}
