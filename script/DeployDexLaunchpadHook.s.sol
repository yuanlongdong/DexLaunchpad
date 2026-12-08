// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {DexLaunchpadHook} from "../src/hooks/DexLaunchpadHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Create2Deployer} from "../src/utils/Create2Deployer.sol";

/// @notice CREATE2 deployment script for the address-bit constrained v4 hook.
/// @dev Set PRIVATE_KEY, POOL_MANAGER, and TREASURY in the local environment.
///      Never commit a .env file or expose the private key.
contract DeployDexLaunchpadHook is Script {
    address internal constant BSC_MAINNET_POOL_MANAGER = 0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF;
    uint160 internal constant HOOK_MASK = (1 << 14) - 1;
    uint160 internal constant REQUIRED_FLAGS = (1 << 6) | (1 << 2);
    uint256 internal constant MAX_SALT_SEARCH = 1_000_000;

    function run() external returns (DexLaunchpadHook hook) {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        address poolManagerAddress = vm.envAddress("POOL_MANAGER");
        address treasury = vm.envAddress("TREASURY");

        require(block.chainid == 56, "BSC_MAINNET_ONLY");
        require(poolManagerAddress == BSC_MAINNET_POOL_MANAGER, "UNEXPECTED_POOL_MANAGER");
        require(poolManagerAddress.code.length != 0, "POOL_MANAGER_HAS_NO_CODE");
        require(treasury != address(0), "ZERO_TREASURY");

        bytes memory initCode = abi.encodePacked(
            type(DexLaunchpadHook).creationCode,
            abi.encode(IPoolManager(poolManagerAddress), treasury)
        );
        bytes32 initCodeHash = keccak256(initCode);

        vm.startBroadcast(privateKey);
        Create2Deployer create2Deployer = new Create2Deployer();
        (bytes32 salt, address predicted) = _mineSalt(address(create2Deployer), initCodeHash);

        console2.log("CREATE2 helper:", address(create2Deployer));
        console2.log("PoolManager:", poolManagerAddress);
        console2.log("Treasury:", treasury);
        console2.log("Mined salt:");
        console2.logBytes32(salt);
        console2.log("Predicted hook:", predicted);

        address deployedHookAddress = create2Deployer.deploy(salt, initCode);
        hook = DexLaunchpadHook(deployedHookAddress);
        vm.stopBroadcast();

        require(address(hook) == predicted, "CREATE2_ADDRESS_MISMATCH");
        require((uint160(address(hook)) & HOOK_MASK) == REQUIRED_FLAGS, "HOOK_FLAGS_MISMATCH");
        console2.log("Deployed DexLaunchpadHook:", address(hook));
    }

    function _mineSalt(address create2Deployer, bytes32 initCodeHash)
        internal
        pure
        returns (bytes32 salt, address predicted)
    {
        for (uint256 i; i < MAX_SALT_SEARCH; ++i) {
            salt = bytes32(i);
            predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), create2Deployer, salt, initCodeHash)
            ))));
            if ((uint160(predicted) & HOOK_MASK) == REQUIRED_FLAGS) return (salt, predicted);
        }
        revert("CREATE2_SALT_NOT_FOUND");
    }
}
