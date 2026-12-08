// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {TokenFactory} from "../src/factory/TokenFactory.sol";

/// @notice Deploys the basic token-creation factory on the selected Foundry RPC.
/// @dev OWNER and TREASURY should normally be multisig-controlled addresses in production.
contract DeployTokenFactory is Script {
    function run() external returns (TokenFactory factory) {
        address owner = vm.envAddress("OWNER");
        address payable treasury = payable(vm.envAddress("TREASURY"));
        uint256 creationFee = vm.envUint("CREATION_FEE_WEI");
        uint256 deployerKey = uint256(vm.envBytes32("DEPLOYER_PRIVATE_KEY"));

        require(owner != address(0), "OWNER_ZERO_ADDRESS");
        require(treasury != address(0), "TREASURY_ZERO_ADDRESS");
        require(owner != treasury, "OWNER_TREASURY_MUST_DIFFER");

        vm.startBroadcast(deployerKey);
        factory = new TokenFactory(owner, treasury, creationFee);
        vm.stopBroadcast();

        console2.log("TokenFactory:", address(factory));
        console2.log("Owner:", owner);
        console2.log("Treasury:", treasury);
        console2.log("Creation fee (wei):", creationFee);
    }
}
