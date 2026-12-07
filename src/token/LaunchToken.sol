// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title LaunchToken
/// @notice Fixed-supply ERC20 token created by the DexLaunchpad factory.
/// @dev No mint, pause, blacklist, transfer-tax or privileged transfer functions.
contract LaunchToken is ERC20 {
    uint8 private immutable _customDecimals;

    error InvalidDecimals(uint8 decimals_);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 wholeTokenSupply_,
        uint8 decimals_,
        address initialHolder_
    ) ERC20(name_, symbol_) {
        if (decimals_ > 18) revert InvalidDecimals(decimals_);
        require(initialHolder_ != address(0), "ZERO_HOLDER");
        _customDecimals = decimals_;
        _mint(initialHolder_, wholeTokenSupply_ * (10 ** uint256(decimals_)));
    }

    function decimals() public view override returns (uint8) {
        return _customDecimals;
    }
}
