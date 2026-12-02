// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Shared order format. The order id is the hash of these fields, so the origin spoke,
/// the destination spoke and the hub all derive the same id without trusting each other.
library FloatTypes {
    uint8 internal constant MODE_INSTANT = 0; // repay the solver as soon as the fill is seen; checked later
    uint8 internal constant MODE_SAFE = 1; // repay only after the finality check passes

    uint8 internal constant CHECK_ESCROW = 0;
    uint8 internal constant CHECK_FILL = 1;

    struct OrderParams {
        uint256 originChainId;
        address originSpoke;
        uint256 nonce;
        address user;
        address recipient;
        uint256 destChainId;
        uint256 amountIn; // locked by the user on the origin chain; what the solver is repaid
        uint256 amountOut; // delivered by the solver on the destination chain
        uint64 fillDeadline; // unix seconds, destination-chain clock
        uint8 mode;
    }

    function orderId(OrderParams memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(p));
    }
}
