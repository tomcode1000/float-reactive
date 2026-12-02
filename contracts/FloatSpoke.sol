// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPayable} from "../lib/reactive-lib-omni/src/interfaces/IPayable.sol";
import {AbstractCallback} from "../lib/reactive-lib-omni/src/base/AbstractCallback.sol";
import {FloatTypes} from "./FloatTypes.sol";

/// @title FloatSpoke
/// @notice One per chain. Holds users' escrow, records solver fills, and pays out only when the
/// FloatHub reactive contract on Reactive Network tells it to (via the callback proxy).
/// @dev The spoke never decides who gets paid. It only (1) takes deposits, (2) records fills,
/// (3) executes payouts the hub requests, and (4) answers the hub's finality checks by reading
/// its own current state, which is what makes a reorged fill or deposit detectable.
contract FloatSpoke is AbstractCallback {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    uint256 public immutable selfChainId;

    uint256 public nonce;
    /// @notice orderId => amount escrowed here (0 = no escrow on this chain's current history).
    mapping(bytes32 => uint256) public escrowed;
    /// @notice orderId => solver that filled it here (address(0) = not filled on current history).
    mapping(bytes32 => address) public filledBy;
    /// @notice payoutId => already executed. Makes hub re-sends idempotent.
    mapping(bytes32 => bool) public paid;

    event Opened(
        bytes32 indexed orderId,
        address indexed user,
        uint256 nonce,
        address recipient,
        uint256 destChainId,
        uint256 amountIn,
        uint256 amountOut,
        uint64 fillDeadline,
        uint8 mode
    );
    event Filled(bytes32 indexed orderId, address indexed solver, uint256 repayChainId);
    event Paid(bytes32 indexed payoutId, address indexed to, uint256 amount);
    event PayoutShort(bytes32 indexed payoutId, uint256 amount, uint256 balance);
    /// @notice One event per batch, so the hub pays for one reactive transaction per batch, not per order.
    event Checked(uint8 kind, bytes32[] orderIds, bool[] ok);
    event Funded(address indexed from, uint256 amount);

    error SameChain();
    error BadAmounts();
    error DeadlinePassed();
    error WrongChain();
    error AlreadyFilled();
    error ChainIdMismatch();
    error BadPayee();

    constructor(IPayable callbackProxy_, address hub_, IERC20 token_, uint256 selfChainId_)
        payable
        AbstractCallback(callbackProxy_, hub_)
    {
        // On a real chain the spoke must know its own id. The local test chain (31337) hosts both
        // "chains" at once, so there the logical id is passed in.
        if (selfChainId_ != block.chainid && block.chainid != 31337) revert ChainIdMismatch();
        token = token_;
        selfChainId = selfChainId_;
    }

    // ---------------------------------------------------------------- users

    /// @notice Lock `amountIn` here and ask for `amountOut` on `destChainId`. The difference is the solver's fee.
    function open(
        uint256 destChainId,
        address recipient,
        uint256 amountIn,
        uint256 amountOut,
        uint64 fillDeadline,
        uint8 mode
    ) external returns (bytes32 id) {
        if (destChainId == selfChainId) revert SameChain();
        if (amountIn == 0 || amountOut == 0 || amountOut > amountIn) revert BadAmounts();
        if (fillDeadline <= block.timestamp) revert DeadlinePassed();
        FloatTypes.OrderParams memory p = FloatTypes.OrderParams({
            originChainId: selfChainId,
            originSpoke: address(this),
            nonce: ++nonce,
            user: msg.sender,
            recipient: recipient,
            destChainId: destChainId,
            amountIn: amountIn,
            amountOut: amountOut,
            fillDeadline: fillDeadline,
            mode: mode > 1 ? 1 : mode
        });
        id = FloatTypes.orderId(p);
        escrowed[id] = amountIn;
        token.safeTransferFrom(msg.sender, address(this), amountIn);
        emit Opened(id, msg.sender, p.nonce, recipient, destChainId, amountIn, amountOut, fillDeadline, p.mode);
    }

    // -------------------------------------------------------------- solvers

    /// @notice Deliver `p.amountOut` to the recipient from the solver's own balance; the caller is repaid.
    /// @param repayChainId Chain the solver wants to be repaid on (usually this one, where it just spent).
    function fill(FloatTypes.OrderParams calldata p, uint256 repayChainId) external returns (bytes32 id) {
        return _fill(p, repayChainId, msg.sender);
    }

    /// @notice Same, but repayment goes to `repayTo`. This is the call an ERC-7683 resolver hands to
    /// solvers: the solver's PaymentRecipient variable is passed here, so payment reaches the account
    /// the solver chose, as the standard requires. `repayTo` also carries any claw-back debt.
    function fill(FloatTypes.OrderParams calldata p, uint256 repayChainId, address repayTo) external returns (bytes32 id) {
        if (repayTo == address(0)) revert BadPayee();
        return _fill(p, repayChainId, repayTo);
    }

    function _fill(FloatTypes.OrderParams calldata p, uint256 repayChainId, address payee) internal returns (bytes32 id) {
        if (p.destChainId != selfChainId) revert WrongChain();
        // Fills after the deadline are refused, so a refund (which only opens after deadline + grace) can never race a fill.
        if (block.timestamp > p.fillDeadline) revert DeadlinePassed();
        id = FloatTypes.orderId(p);
        if (filledBy[id] != address(0)) revert AlreadyFilled();
        filledBy[id] = payee;
        token.safeTransferFrom(msg.sender, p.recipient, p.amountOut);
        emit Filled(id, payee, repayChainId);
    }

    /// @notice Add liquidity / reserve. The hub counts it as available on this chain.
    function fund(uint256 amount) external {
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Funded(msg.sender, amount);
    }

    // ------------------------------------------------------------ callbacks

    /// @notice Executes a payout the hub decided on. Idempotent per payoutId, never reverts on a
    /// short balance (a revert would still be billed); the hub re-sends until it sees `Paid`.
    function payout(address hub_, bytes32 payoutId, address to, uint256 amount)
        external
        onlyServiceProvider
        onlyCallbackSender(hub_)
    {
        if (paid[payoutId]) return;
        uint256 bal = token.balanceOf(address(this));
        if (bal < amount) {
            emit PayoutShort(payoutId, amount, bal);
            return;
        }
        paid[payoutId] = true;
        token.safeTransfer(to, amount);
        emit Paid(payoutId, to, amount);
    }

    /// @notice Finality check. Reads this chain's *current* state, so anything a reorg removed shows up as missing.
    function check(address hub_, bytes32[] calldata escrowIds, bytes32[] calldata fillIds)
        external
        onlyServiceProvider
        onlyCallbackSender(hub_)
    {
        if (escrowIds.length > 0) {
            bool[] memory ok = new bool[](escrowIds.length);
            for (uint256 i = 0; i < escrowIds.length; i++) ok[i] = escrowed[escrowIds[i]] != 0;
            emit Checked(FloatTypes.CHECK_ESCROW, escrowIds, ok);
        }
        if (fillIds.length > 0) {
            bool[] memory ok = new bool[](fillIds.length);
            for (uint256 i = 0; i < fillIds.length; i++) ok[i] = filledBy[fillIds[i]] != address(0);
            emit Checked(FloatTypes.CHECK_FILL, fillIds, ok);
        }
    }

    /// @notice Lets anyone settle this contract's callback debt from its own ETH balance.
    function coverDebt() external {
        _coverDebt();
    }
}
