// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Local stand-in for a destination chain's callback proxy. Like the real proxy it
/// overwrites the payload's first argument with the requesting reactive contract's address,
/// calls the recipient, and does not bubble a revert (it emits CallbackFailure instead).
contract MockCallbackProxy {
    event CallbackFailure(address indexed recipient, address indexed sender, bytes reason);
    event CallbackDelivered(address indexed recipient, address indexed sender);

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function deliver(address sender, address recipient, bytes memory payload) external returns (bool ok) {
        require(payload.length >= 36, "payload too short");
        // Overwrite bytes [4, 36): the first ABI word, which must be declared as an address.
        assembly {
            mstore(add(payload, 36), sender)
        }
        bytes memory ret;
        (ok, ret) = recipient.call(payload);
        if (ok) emit CallbackDelivered(recipient, sender);
        else emit CallbackFailure(recipient, sender, ret);
    }
}
