// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "../../lib/reactive-lib-omni/src/interfaces/ISystemContract.sol";

/// @notice Local stand-in for Reactive Omni's system contract (0x8888...8888), modelled on
/// Reactive-Network/reactive-test-lib but updated for Omni's requestCallbackV_1_0 API.
/// Tests etch this code at the real system address.
contract MockSystemContract {
    struct Sub {
        address rc;
        uint256 chainId;
        address contract_;
        uint256 topic0;
        bool active;
    }

    Sub[] public subs;

    event CallbackRequest(
        uint256 indexed chainId,
        address indexed sender,
        address indexed recipient,
        ISystemContract.CallbackVersion version,
        bytes configuration
    );
    event Subscribed(address indexed rc, uint256 chainId, address contract_, uint256 topic0);
    event Unsubscribed(address indexed rc, uint256 chainId, address contract_, uint256 topic0);

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function subscribe(uint256 chainId_, address contract_, uint256 topic0_, uint256, uint256, uint256) external {
        subs.push(Sub(msg.sender, chainId_, contract_, topic0_, true));
        emit Subscribed(msg.sender, chainId_, contract_, topic0_);
    }

    function unsubscribe(uint256 chainId_, address contract_, uint256 topic0_, uint256, uint256, uint256) external {
        for (uint256 i = 0; i < subs.length; i++) {
            Sub storage s = subs[i];
            if (s.active && s.rc == msg.sender && s.chainId == chainId_ && s.contract_ == contract_ && s.topic0 == topic0_) {
                s.active = false;
            }
        }
        emit Unsubscribed(msg.sender, chainId_, contract_, topic0_);
    }

    function isSubscribed(address rc, uint256 chainId_, address contract_, uint256 topic0_) external view returns (bool) {
        for (uint256 i = 0; i < subs.length; i++) {
            Sub storage s = subs[i];
            if (s.active && s.rc == rc && s.chainId == chainId_ && s.contract_ == contract_ && s.topic0 == topic0_) return true;
        }
        return false;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory config_) external {
        emit CallbackRequest(config_.chainId, msg.sender, config_.recipient, ISystemContract.CallbackVersion.V_1_0, abi.encode(config_));
    }

    function requestCallback(ISystemContract.CallbackVersion version_, bytes memory config_) external {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = abi.decode(config_, (ISystemContract.CallbackConfiguration_V_1_0));
        emit CallbackRequest(c.chainId, msg.sender, c.recipient, version_, config_);
    }
}
