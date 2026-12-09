// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {AirdropDistributor} from "../src/airdrop/AirdropDistributor.sol";

/// @notice Deploys the stateless, non-custodial ERC-20 batch airdrop executor.
contract DeployAirdropDistributor is Script {
    function run() external returns (AirdropDistributor distributor) {
        uint256 deployerKey = uint256(vm.envBytes32("DEPLOYER_PRIVATE_KEY"));
        vm.startBroadcast(deployerKey);
        distributor = new AirdropDistributor();
        vm.stopBroadcast();
        console2.log("AirdropDistributor:", address(distributor));
    }
}
