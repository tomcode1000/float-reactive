// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet stand-in for USDC (6 decimals). Anyone can mint up to 10,000 per call so judges can run a solver.
contract FloatUSD is ERC20 {
    uint256 public constant MAX_MINT = 10_000e6;

    error TooMuch();

    constructor() ERC20("Float Test USD", "fUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (amount > MAX_MINT) revert TooMuch();
        _mint(to, amount);
    }
}
