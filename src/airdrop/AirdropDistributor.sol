// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title AirdropDistributor
/// @notice Executes a bounded ERC-20 airdrop in one transaction.
/// @dev The caller approves this contract for the exact total before calling airdrop.
contract AirdropDistributor is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_RECIPIENTS = 200;

    error InvalidToken();
    error InvalidArrayLength();
    error TooManyRecipients(uint256 supplied, uint256 maximum);
    error ZeroRecipient(uint256 index);
    error ZeroAmount(uint256 index);

    event AirdropExecuted(
        address indexed token,
        address indexed sender,
        uint256 recipientCount,
        uint256 totalAmount
    );

    function airdrop(
        IERC20 token,
        address[] calldata recipients,
        uint256[] calldata amounts
    ) external nonReentrant {
        if (address(token).code.length == 0) revert InvalidToken();
        if (recipients.length == 0 || recipients.length != amounts.length) {
            revert InvalidArrayLength();
        }
        if (recipients.length > MAX_RECIPIENTS) {
            revert TooManyRecipients(recipients.length, MAX_RECIPIENTS);
        }

        uint256 total;
        for (uint256 i; i < recipients.length; ++i) {
            if (recipients[i] == address(0)) revert ZeroRecipient(i);
            if (amounts[i] == 0) revert ZeroAmount(i);
            total += amounts[i];
        }

        for (uint256 i; i < recipients.length; ++i) {
            token.safeTransferFrom(msg.sender, recipients[i], amounts[i]);
        }

        emit AirdropExecuted(address(token), msg.sender, recipients.length, total);
    }
}
