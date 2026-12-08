// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Minimal owner-only CREATE2 deployer used for Uniswap v4 Hook address mining.
/// @dev The EOA that creates this helper is the only account allowed to deploy through it.
contract Create2Deployer {
    address public immutable deployer;

    error Unauthorized();
    error Create2DeploymentFailed();

    event ContractDeployed(address indexed deployed, bytes32 indexed salt, bytes32 initCodeHash);

    constructor() {
        deployer = msg.sender;
    }

    function deploy(bytes32 salt, bytes calldata initCode) external returns (address deployed) {
        if (msg.sender != deployer) revert Unauthorized();

        bytes memory code = initCode;
        assembly ("memory-safe") {
            deployed := create2(0, add(code, 0x20), mload(code), salt)
        }
        if (deployed == address(0)) revert Create2DeploymentFailed();

        emit ContractDeployed(deployed, salt, keccak256(initCode));
    }
}
