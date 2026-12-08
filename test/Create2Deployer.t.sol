// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Create2Deployer} from "../src/utils/Create2Deployer.sol";

contract Create2TestTarget {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }
}

contract Create2DeployerTest is Test {
    uint160 internal constant HOOK_MASK = (1 << 14) - 1;
    uint160 internal constant REQUIRED_FLAGS = (1 << 6) | (1 << 2);

    function testDeployUsesHelperAddressForCreate2AndMinedPermissionBits() public {
        Create2Deployer helper = new Create2Deployer();
        bytes memory initCode = abi.encodePacked(
            type(Create2TestTarget).creationCode,
            abi.encode(address(this))
        );
        bytes32 initCodeHash = keccak256(initCode);

        (bytes32 salt, address predicted) = _mineSalt(address(helper), initCodeHash);
        address deployed = helper.deploy(salt, initCode);

        assertEq(deployed, predicted, "CREATE2 address must use helper as deployer");
        assertEq(uint160(deployed) & HOOK_MASK, REQUIRED_FLAGS, "permission bits must match Hook");
        assertEq(Create2TestTarget(deployed).owner(), address(this));
        assertGt(deployed.code.length, 0, "deployed target must have runtime bytecode");
    }

    function testOnlyCreatorCanUseCreate2Helper() public {
        Create2Deployer helper = new Create2Deployer();
        bytes memory initCode = type(Create2TestTarget).creationCode;
        vm.prank(address(0xBEEF));
        vm.expectRevert(Create2Deployer.Unauthorized.selector);
        helper.deploy(bytes32(uint256(1)), initCode);
    }

    function _mineSalt(address create2Deployer, bytes32 initCodeHash)
        internal
        pure
        returns (bytes32 salt, address predicted)
    {
        for (uint256 i; i < 1_000_000; ++i) {
            salt = bytes32(i);
            predicted = address(uint160(uint256(keccak256(
                abi.encodePacked(bytes1(0xff), create2Deployer, salt, initCodeHash)
            ))));
            if ((uint160(predicted) & HOOK_MASK) == REQUIRED_FLAGS) return (salt, predicted);
        }
        revert("CREATE2_SALT_NOT_FOUND");
    }
}
