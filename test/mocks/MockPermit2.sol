// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IERC20TransferFrom {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @dev Minimal local Permit2 stand-in for deterministic PositionManager unit tests only.
contract MockPermit2 {
    mapping(address owner => mapping(address token => mapping(address spender => uint160 amount))) public allowance;

    function approve(address token, address spender, uint160 amount, uint48) external {
        allowance[msg.sender][token][spender] = amount;
    }

    function transferFrom(address from, address to, uint160 amount, address token) external {
        uint160 allowed = allowance[from][token][msg.sender];
        require(allowed >= amount, "PERMIT2_ALLOWANCE");
        allowance[from][token][msg.sender] = allowed - amount;
        require(IERC20TransferFrom(token).transferFrom(from, to, amount), "ERC20_TRANSFER_FAILED");
    }
}
