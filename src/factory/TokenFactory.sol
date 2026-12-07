// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {LaunchToken} from "../token/LaunchToken.sol";

/// @title TokenFactory
/// @notice Creates fixed-supply tokens and forwards the exact native creation fee to Treasury.
contract TokenFactory is Ownable2Step, ReentrancyGuard {
    uint256 public constant MAX_CREATION_FEE = 1 ether;
    uint256 public constant FACTORY_VERSION = 2;

    address payable public treasury;
    uint256 public creationFee;
    mapping(address => bool) public isLaunchToken;
    address[] private _tokens;

    error InvalidAddress();
    error OwnerTreasuryMustDiffer();
    error InvalidFee();
    error IncorrectCreationFee(uint256 expected, uint256 actual);
    error FeeExceedsMax(uint256 currentFee, uint256 maxFee);
    error TreasuryTransferFailed();
    error InvalidTokenParameters();

    event TokenCreated(
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        uint256 wholeTokenSupply,
        uint8 decimals
    );
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event CreationFeeUpdated(uint256 oldFee, uint256 newFee);

    constructor(address initialOwner_, address payable treasury_, uint256 creationFee_)
        Ownable(initialOwner_)
    {
        if (treasury_ == address(0)) revert InvalidAddress();
        if (treasury_ == initialOwner_) revert OwnerTreasuryMustDiffer();
        if (creationFee_ > MAX_CREATION_FEE) revert InvalidFee();
        treasury = treasury_;
        creationFee = creationFee_;
    }

    /// @param maxFee Maximum creation fee (wei) accepted by the caller for this transaction.
    /// The caller should pass the fee read immediately before submission.
    function createToken(
        string calldata name_,
        string calldata symbol_,
        uint256 wholeTokenSupply_,
        uint8 decimals_,
        uint256 maxFee
    ) external payable nonReentrant returns (address token) {
        if (
            bytes(name_).length == 0 || bytes(name_).length > 64 ||
            bytes(symbol_).length == 0 || bytes(symbol_).length > 16 ||
            wholeTokenSupply_ == 0 || decimals_ > 18
        ) {
            revert InvalidTokenParameters();
        }
        if (creationFee > maxFee) revert FeeExceedsMax(creationFee, maxFee);
        if (msg.value != creationFee) {
            revert IncorrectCreationFee(creationFee, msg.value);
        }

        LaunchToken created = new LaunchToken(
            name_, symbol_, wholeTokenSupply_, decimals_, msg.sender
        );
        token = address(created);
        isLaunchToken[token] = true;
        _tokens.push(token);

        (bool ok,) = treasury.call{value: msg.value}("");
        if (!ok) revert TreasuryTransferFailed();

        emit TokenCreated(
            token, msg.sender, name_, symbol_, wholeTokenSupply_, decimals_
        );
    }

    function setTreasury(address payable newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert InvalidAddress();
        if (newTreasury == owner()) revert OwnerTreasuryMustDiffer();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    /// @dev Prevent ownership acceptance from collapsing owner and treasury controls.
    function _transferOwnership(address newOwner) internal override {
        if (newOwner != address(0) && newOwner == treasury) revert OwnerTreasuryMustDiffer();
        super._transferOwnership(newOwner);
    }

    function setCreationFee(uint256 newFee) external onlyOwner {
        if (newFee > MAX_CREATION_FEE) revert InvalidFee();
        emit CreationFeeUpdated(creationFee, newFee);
        creationFee = newFee;
    }

    function tokenCount() external view returns (uint256) {
        return _tokens.length;
    }

    function tokenAt(uint256 index) external view returns (address) {
        return _tokens[index];
    }
}
