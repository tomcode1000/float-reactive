// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ISystemContract} from "../lib/reactive-lib-omni/src/interfaces/ISystemContract.sol";
import {AbstractReactive} from "../lib/reactive-lib-omni/src/base/AbstractReactive.sol";
import {FloatTypes} from "./FloatTypes.sol";

/// @title FloatHub
/// @notice Reactive contract on Reactive Network. It watches every FloatSpoke, keeps one ledger of
/// all escrow across chains, and decides who is paid, on which chain, from whose escrow:
///  - a solver is repaid seconds after its fill lands, on the chain it asks for when that chain
///    holds enough escrow (netting), otherwise the remainder comes from the other chain(s);
///  - every fast repayment is provisional: after a per-chain delay a Cron tick asks both spokes
///    whether the deposit and the fill still exist; if either vanished (reorg), the user is made
///    whole first and the solver carries a debt cleared from its next repayments;
///  - unfilled orders are refunded automatically after deadline + grace.
contract FloatHub is AbstractReactive {
    // ---------------------------------------------------------------- constants

    address internal constant LEGACY_SYSTEM_ADDR = 0x0000000000000000000000000000000000fffFfF;
    uint256 internal constant CRON10_TOPIC_0 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;

    uint256 internal constant OPENED_TOPIC_0 =
        uint256(keccak256("Opened(bytes32,address,uint256,address,uint256,uint256,uint256,uint64,uint8)"));
    uint256 internal constant FILLED_TOPIC_0 = uint256(keccak256("Filled(bytes32,address,uint256)"));
    uint256 internal constant PAID_TOPIC_0 = uint256(keccak256("Paid(bytes32,address,uint256)"));
    uint256 internal constant CHECKED_TOPIC_0 = uint256(keccak256("Checked(uint8,bytes32[],bool[])"));
    uint256 internal constant CRON100_TOPIC_0 = 0xb49937fb8970e19fd46d48f7e3fb00d659deac0347f79cd7cb542f0fc1503c70;
    uint256 internal constant CRON1000_TOPIC_0 = 0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4;
    uint256 internal constant FUNDED_TOPIC_0 = uint256(keccak256("Funded(address,uint256)"));

    uint64 internal constant PAYOUT_GAS = 300_000;
    uint64 internal constant CHECK_GAS = 1_000_000;
    uint256 internal constant MAX_CHECKS_PER_TICK = 24;
    uint256 internal constant CHECK_CHUNK = 8; // ids per check callback, so each answer is a small reactive tx
    /// @dev Reactive caps a reactive transaction at 900,000 gas. Loops that send payouts stop while at
    /// least this much is left, which covers one more decision plus the rest of the transaction.
    uint256 internal constant GAS_RESERVE = 300_000;
    uint256 internal constant MAX_SCAN_PER_TICK = 16;
    uint256 internal constant MAX_RESENDS_PER_TICK = 8;

    enum Status { None, Open, Filled, Final, Refunded, Failed }

    // Check bookkeeping bits
    uint8 internal constant ESCROW_SEEN = 1;
    uint8 internal constant ESCROW_OK = 2;
    uint8 internal constant FILL_SEEN = 4;
    uint8 internal constant FILL_OK = 8;
    uint8 internal constant REFUNDING = 16; // expired unfilled order: escrow check sent before refunding
    uint8 internal constant QUEUED = 32; // its decision is waiting in decisionQueue

    struct Order {
        uint256 originChainId;
        uint256 destChainId;
        address user;
        address solver;
        uint256 repayChainId;
        uint256 amountIn;
        uint64 fillDeadline;
        uint64 openedAt; // Reactive clock
        uint64 filledAt; // Reactive clock
        uint64 checkDue; // Reactive clock
        uint8 mode;
        uint8 checks;
        bool solverPaid;
        Status status;
    }

    struct PendingFill {
        address solver;
        uint256 repayChainId;
        uint256 chainId;
    }

    struct Owed {
        bytes32 orderId;
        address to;
        uint256 amount;
        uint256 preferred;
        uint8 reason;
    }

    struct Payout {
        uint256 chainId;
        address to;
        uint256 amount;
        uint64 sentAt;
        bool done;
    }

    // ---------------------------------------------------------------- state

    address public owner;
    uint256[] public chains;
    mapping(uint256 => address) public spokeOf;
    mapping(uint256 => uint64) public checkDelay; // seconds, per chain (its safe-head lag)
    uint64 public refundGrace = 120; // seconds after fillDeadline before an unfilled order is refunded
    uint64 public resendAfter = 120; // seconds before an unconfirmed payout is re-sent
    /// @notice Cron topic the hub ticks on: Cron10 (~10 s), Cron100 (~2 min), Cron1000 (~17 min), or 0 for off.
    uint256 public cronTopic;

    mapping(bytes32 => Order) public orders;
    mapping(bytes32 => PendingFill) public pendingFills; // fill seen before its deposit
    /// @notice Tokens on each chain's spoke not yet committed to any payout. Can go negative only
    /// after a phantom deposit is discovered (the reserve then covers the gap).
    mapping(uint256 => int256) public available;
    mapping(address => uint256) public debt; // solver => owed back after a vanished fill/deposit
    mapping(bytes32 => Payout) public payouts;

    bytes32[] public openList; // orders awaiting fill, scanned for refunds
    uint256 public scanCursor;
    bytes32[] public checkQueue; // filled orders, in order of checkDue
    uint256 public checkHead;
    bytes32[] public payoutList; // payouts awaiting `Paid`
    uint256 public resendCursor;
    uint256 public payoutSeq;
    Owed[] public owedList; // amounts that could not be placed yet, paid oldest-first on later ticks
    uint256 public owedHead;
    bytes32[] public decisionQueue; // orders whose check answers are in, waiting for their decision
    uint256 public decisionHead;

    // Running stats for the dashboard / eval
    int256 public reserve; // funded liquidity minus losses plus recovered debt
    uint256 public repaidOnChosenChain; // solver repayment volume delivered on the chain it asked for
    uint256 public repaidElsewhere; // ...delivered on another chain because the chosen one lacked escrow
    uint256 public shortfall; // volume that could not be placed anywhere yet (should stay 0)

    // ---------------------------------------------------------------- events

    event SpokeAdded(uint256 indexed chainId, address spoke, uint64 checkDelay);
    event OrderOpened(bytes32 indexed orderId, uint256 originChainId, uint256 destChainId, uint256 amountIn, uint8 mode);
    event OrderFilled(bytes32 indexed orderId, address indexed solver, uint256 repayChainId, bool instant);
    event PayoutSent(bytes32 indexed payoutId, bytes32 indexed orderId, uint256 chainId, address to, uint256 amount, uint8 reason);
    event PayoutConfirmed(bytes32 indexed payoutId);
    event ChecksSent(uint256 indexed chainId, uint256 escrows, uint256 fills);
    event OrderFinal(bytes32 indexed orderId);
    event OrderRefunded(bytes32 indexed orderId, uint256 amount);
    event ReorgCaught(bytes32 indexed orderId, bool escrowMissing, bool fillMissing, address indexed solver, uint256 debtAdded);
    event DebtRecovered(address indexed solver, uint256 amount);
    event LateFill(bytes32 indexed orderId, address indexed solver);
    event Shortfall(bytes32 indexed orderId, address indexed to, uint256 amount);

    // payout reasons
    uint8 internal constant R_REPAY = 0;
    uint8 internal constant R_REFUND = 1;
    uint8 internal constant R_MAKE_WHOLE = 2;
    uint8 internal constant R_LATE_FILL = 3;

    error NotOwner();
    error UnknownSpoke();
    error BadCronTopic();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor() payable {
        owner = msg.sender;
    }

    // ---------------------------------------------------------------- admin

    /// @notice Register a spoke and subscribe to its events. Called after the spoke is deployed
    /// with this hub's address (the spoke stores it immutably as its only callback sender).
    function addSpoke(uint256 chainId, address spoke, uint64 checkDelay_) external onlyOwner {
        if (spokeOf[chainId] == address(0)) chains.push(chainId);
        spokeOf[chainId] = spoke;
        checkDelay[chainId] = checkDelay_;
        uint256[5] memory topics = [OPENED_TOPIC_0, FILLED_TOPIC_0, PAID_TOPIC_0, CHECKED_TOPIC_0, FUNDED_TOPIC_0];
        for (uint256 i = 0; i < topics.length; i++) {
            SYSTEM.subscribe(chainId, spoke, topics[i], REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        emit SpokeAdded(chainId, spoke, checkDelay_);
    }

    function setCheckDelay(uint256 chainId, uint64 d) external onlyOwner {
        checkDelay[chainId] = d;
    }

    function setTimers(uint64 refundGrace_, uint64 resendAfter_) external onlyOwner {
        refundGrace = refundGrace_;
        resendAfter = resendAfter_;
    }

    /// @notice Choose the tick interval. Ticks bill on every tick, so pick the longest that fits
    /// (checks wait for each chain's safe delay anyway) and switch off when idle (topic 0).
    function setCron(uint256 topic) external onlyOwner {
        if (topic != 0 && topic != CRON10_TOPIC_0 && topic != CRON100_TOPIC_0 && topic != CRON1000_TOPIC_0) revert BadCronTopic();
        if (topic == cronTopic) return;
        if (cronTopic != 0) {
            SYSTEM.unsubscribe(block.chainid, LEGACY_SYSTEM_ADDR, cronTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        cronTopic = topic;
        if (topic != 0) {
            SYSTEM.subscribe(block.chainid, LEGACY_SYSTEM_ADDR, topic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
    }

    function coverDebt() external {
        _coverDebt();
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        _pay(to, amount);
    }

    // ---------------------------------------------------------------- react

    function react(LogRecord calldata log_) external onlySystem {
        if (log_.contractAddress == LEGACY_SYSTEM_ADDR) {
            if (cronTopic != 0 && log_.topic0 == cronTopic) _tick();
            return;
        }
        // Defence in depth: subscriptions already filter by contract, but never trust a log from an unregistered spoke.
        if (spokeOf[log_.chainId] == address(0) || spokeOf[log_.chainId] != log_.contractAddress) return;

        if (log_.topic0 == OPENED_TOPIC_0) _onOpened(log_);
        else if (log_.topic0 == FILLED_TOPIC_0) _onFilled(log_);
        else if (log_.topic0 == PAID_TOPIC_0) _onPaid(log_);
        else if (log_.topic0 == CHECKED_TOPIC_0) _onChecked(log_);
        else if (log_.topic0 == FUNDED_TOPIC_0) _onFunded(log_);
        _drainDecisions();
    }

    // ---------------------------------------------------------------- handlers

    function _onOpened(LogRecord calldata log_) internal {
        bytes32 id = bytes32(log_.topic1);
        if (orders[id].status != Status.None) return; // duplicate delivery
        (, , uint256 destChainId, uint256 amountIn, , uint64 fillDeadline, uint8 mode) =
            abi.decode(log_.data, (uint256, address, uint256, uint256, uint256, uint64, uint8));
        Order storage o = orders[id];
        o.originChainId = log_.chainId;
        o.destChainId = destChainId;
        o.user = address(uint160(log_.topic2));
        o.amountIn = amountIn;
        o.fillDeadline = fillDeadline;
        o.mode = mode;
        o.openedAt = uint64(block.timestamp);
        o.status = Status.Open;
        available[log_.chainId] += int256(amountIn);
        openList.push(id);
        emit OrderOpened(id, log_.chainId, destChainId, amountIn, mode);

        PendingFill memory pf = pendingFills[id];
        if (pf.solver != address(0)) {
            delete pendingFills[id];
            _applyFill(id, pf.solver, pf.repayChainId, pf.chainId);
        }
    }

    function _onFilled(LogRecord calldata log_) internal {
        bytes32 id = bytes32(log_.topic1);
        address solver = address(uint160(log_.topic2));
        uint256 repayChainId = abi.decode(log_.data, (uint256));
        Order storage o = orders[id];
        if (o.status == Status.None) {
            // The fill's log reached us before the deposit's log (chains are delivered independently).
            if (pendingFills[id].solver == address(0)) pendingFills[id] = PendingFill(solver, repayChainId, log_.chainId);
            return;
        }
        _applyFill(id, solver, repayChainId, log_.chainId);
    }

    function _applyFill(bytes32 id, address solver, uint256 repayChainId, uint256 fillChainId) internal {
        Order storage o = orders[id];
        if (fillChainId != o.destChainId) return; // a fill on the wrong chain is not a fill of this order
        if (o.status == Status.Refunded) {
            // Only possible if Reactive delivered the fill later than refundGrace. The honest solver is
            // still repaid, from the reserve, so it never pays for our latency.
            o.solver = solver;
            reserve -= int256(o.amountIn);
            emit LateFill(id, solver);
            _distribute(id, solver, o.amountIn, _validRepayChain(repayChainId, o.destChainId), R_LATE_FILL);
            return;
        }
        if (o.status != Status.Open) return;
        o.status = Status.Filled;
        o.solver = solver;
        o.repayChainId = _validRepayChain(repayChainId, o.destChainId);
        o.filledAt = uint64(block.timestamp);
        uint64 d = checkDelay[o.originChainId] > checkDelay[o.destChainId] ? checkDelay[o.originChainId] : checkDelay[o.destChainId];
        o.checkDue = uint64(block.timestamp) + d;
        checkQueue.push(id);

        bool instant = o.mode == FloatTypes.MODE_INSTANT && debt[solver] == 0;
        emit OrderFilled(id, solver, o.repayChainId, instant);
        if (instant) _repaySolver(id);
    }

    function _onPaid(LogRecord calldata log_) internal {
        bytes32 payoutId = bytes32(log_.topic1);
        Payout storage p = payouts[payoutId];
        if (p.amount == 0 || p.done) return;
        p.done = true;
        emit PayoutConfirmed(payoutId);
    }

    function _onFunded(LogRecord calldata log_) internal {
        uint256 amount = abi.decode(log_.data, (uint256));
        available[log_.chainId] += int256(amount);
        reserve += int256(amount);
    }

    /// @dev One log carries a whole batch of answers, so a batch costs one reactive transaction, not one per order.
    function _onChecked(LogRecord calldata log_) internal {
        (uint8 kind, bytes32[] memory ids, bool[] memory oks) = abi.decode(log_.data, (uint8, bytes32[], bool[]));
        if (ids.length != oks.length) return;
        for (uint256 i = 0; i < ids.length; i++) _applyCheck(ids[i], kind, oks[i], log_.chainId);
    }

    /// @dev Records an answer. The decision it unlocks (which may send payouts) is queued, not run here,
    /// so a big batch of answers never pushes one reactive transaction past Reactive's gas cap.
    function _applyCheck(bytes32 id, uint8 kind, bool ok, uint256 chainId) internal {
        Order storage o = orders[id];
        if (o.status == Status.Open && o.checks & REFUNDING != 0) {
            // Expired, unfilled: refund only a deposit the origin chain still has.
            if (kind != FloatTypes.CHECK_ESCROW || chainId != o.originChainId || o.checks & ESCROW_SEEN != 0) return;
            o.checks |= ESCROW_SEEN | (ok ? ESCROW_OK : 0);
            _enqueue(id);
            return;
        }
        if (o.status != Status.Filled) return;
        if (kind == FloatTypes.CHECK_ESCROW) {
            if (chainId != o.originChainId || o.checks & ESCROW_SEEN != 0) return;
            o.checks |= ESCROW_SEEN | (ok ? ESCROW_OK : 0);
        } else {
            if (chainId != o.destChainId || o.checks & FILL_SEEN != 0) return;
            o.checks |= FILL_SEEN | (ok ? FILL_OK : 0);
        }
        if (o.checks & (ESCROW_SEEN | FILL_SEEN) == (ESCROW_SEEN | FILL_SEEN)) _enqueue(id);
    }

    function _enqueue(bytes32 id) internal {
        Order storage o = orders[id];
        if (o.checks & QUEUED != 0) return;
        o.checks |= QUEUED;
        decisionQueue.push(id);
    }

    /// @dev Works off queued decisions while gas allows. Runs at the end of every reactive transaction,
    /// so spare gas from any event keeps the queue moving; whatever is left waits for the next one.
    function _drainDecisions() internal {
        while (decisionHead < decisionQueue.length && gasleft() > GAS_RESERVE) {
            bytes32 id = decisionQueue[decisionHead++];
            Order storage o = orders[id];
            if (o.status == Status.Open && o.checks & REFUNDING != 0) _refundOrFail(id);
            else if (o.status == Status.Filled) _resolve(id);
        }
    }

    function _refundOrFail(bytes32 id) internal {
        Order storage o = orders[id];
        if (o.checks & ESCROW_OK != 0) {
            o.status = Status.Refunded;
            emit OrderRefunded(id, o.amountIn);
            _distribute(id, o.user, o.amountIn, o.originChainId, R_REFUND);
        } else {
            available[o.originChainId] -= int256(o.amountIn);
            o.status = Status.Failed;
            emit ReorgCaught(id, true, false, address(0), 0);
        }
    }

    /// @dev Both answers are in. Decide what really happened.
    function _resolve(bytes32 id) internal {
        Order storage o = orders[id];
        bool escrowOk = o.checks & ESCROW_OK != 0;
        bool fillOk = o.checks & FILL_OK != 0;

        if (escrowOk && fillOk) {
            o.status = Status.Final;
            if (!o.solverPaid) _repaySolver(id); // safe mode, or a solver that was in debt
            emit OrderFinal(id);
            return;
        }

        uint256 debtAdded;
        if (!escrowOk) {
            // Phantom deposit: the money we counted on the origin chain never existed there.
            available[o.originChainId] -= int256(o.amountIn);
            if (o.solverPaid) {
                debtAdded = o.amountIn; // the solver was repaid out of other people's escrow
                reserve -= int256(o.amountIn);
            }
            // If the fill did happen, the solver delivered against a deposit that vanished:
            // that is the solver's origin risk, stated in the order assumptions.
            o.status = Status.Failed;
        } else {
            // Deposit real, fill vanished: the user got nothing. Make the user whole first.
            if (o.solverPaid) {
                debtAdded = o.amountIn;
                reserve -= int256(o.amountIn);
            }
            o.status = Status.Refunded;
            _distribute(id, o.user, o.amountIn, o.originChainId, R_MAKE_WHOLE);
        }
        if (debtAdded > 0) debt[o.solver] += debtAdded;
        emit ReorgCaught(id, !escrowOk, !fillOk, o.solver, debtAdded);
    }

    // ---------------------------------------------------------------- money

    function _repaySolver(bytes32 id) internal {
        Order storage o = orders[id];
        o.solverPaid = true;
        uint256 amount = o.amountIn;
        uint256 d = debt[o.solver];
        if (d > 0) {
            uint256 take = d < amount ? d : amount;
            debt[o.solver] = d - take;
            reserve += int256(take); // recovered debt stays in the pool as reserve
            amount -= take;
            emit DebtRecovered(o.solver, take);
        }
        if (amount > 0) _distribute(id, o.solver, amount, o.repayChainId, R_REPAY);
    }

    /// @dev Pays `amount` to `to`, as much as possible on `preferred`, the rest on other chains.
    function _distribute(bytes32 id, address to, uint256 amount, uint256 preferred, uint8 reason) internal {
        uint256 left = _payFrom(id, preferred, to, amount, reason);
        uint256 onPreferred = amount - left;
        for (uint256 i = 0; i < chains.length && left > 0; i++) {
            if (chains[i] != preferred) left = _payFrom(id, chains[i], to, left, reason);
        }
        if (reason == R_REPAY) {
            repaidOnChosenChain += onPreferred;
            repaidElsewhere += (amount - left) - onPreferred;
        }
        if (left > 0) {
            // Only possible once the reserve is used up. Never dropped: queued and paid on later ticks.
            shortfall += left;
            owedList.push(Owed(id, to, left, preferred, reason));
            emit Shortfall(id, to, left);
        }
    }

    /// @dev Pays queued shortfalls, oldest first, as liquidity comes back.
    function _retryOwed() internal {
        uint256 steps;
        while (owedHead < owedList.length && steps++ < MAX_RESENDS_PER_TICK && gasleft() > GAS_RESERVE) {
            Owed storage w = owedList[owedHead];
            uint256 left = _payFrom(w.orderId, w.preferred, w.to, w.amount, w.reason);
            for (uint256 i = 0; i < chains.length && left > 0; i++) {
                if (chains[i] != w.preferred) left = _payFrom(w.orderId, chains[i], w.to, left, w.reason);
            }
            shortfall -= w.amount - left;
            if (left > 0) {
                w.amount = left;
                return; // still short; try again next tick
            }
            owedHead++;
        }
    }

    function _payFrom(bytes32 id, uint256 chainId, address to, uint256 want, uint8 reason) internal returns (uint256 left) {
        int256 av = available[chainId];
        if (av <= 0 || want == 0) return want;
        uint256 part = uint256(av) < want ? uint256(av) : want;
        available[chainId] = av - int256(part);
        bytes32 payoutId = keccak256(abi.encode(id, chainId, reason, ++payoutSeq));
        payouts[payoutId] = Payout(chainId, to, part, uint64(block.timestamp), false);
        payoutList.push(payoutId);
        _sendPayout(payoutId);
        emit PayoutSent(payoutId, id, chainId, to, part, reason);
        return want - part;
    }

    function _sendPayout(bytes32 payoutId) internal {
        Payout storage p = payouts[payoutId];
        p.sentAt = uint64(block.timestamp);
        bytes memory payload = abi.encodeWithSignature("payout(address,bytes32,address,uint256)", address(0), payoutId, p.to, p.amount);
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({chainId: p.chainId, recipient: spokeOf[p.chainId], gasLimit: PAYOUT_GAS, payload: payload})
        );
    }

    // ---------------------------------------------------------------- cron

    function _tick() internal {
        _refundExpired(); // queues an escrow check for each expired order...
        _sendDueChecks(); // ...which goes out in the same tick when already due
        _resendStuckPayouts();
        _retryOwed();
        _drainDecisions();
    }

    function _sendDueChecks() internal {
        uint256 n;
        uint256 end = checkHead;
        while (end < checkQueue.length && n < MAX_CHECKS_PER_TICK && orders[checkQueue[end]].checkDue <= block.timestamp) {
            end++;
            n++;
        }
        if (n == 0) return;
        for (uint256 c = 0; c < chains.length; c++) {
            uint256 chainId = chains[c];
            uint256 ne;
            uint256 nf;
            for (uint256 i = checkHead; i < end; i++) {
                Order storage o = orders[checkQueue[i]];
                if (_refundCheck(o)) {
                    if (o.originChainId == chainId) ne++;
                    continue;
                }
                if (o.status != Status.Filled) continue;
                if (o.originChainId == chainId) ne++;
                if (o.destChainId == chainId) nf++;
            }
            if (ne + nf == 0) continue;
            bytes32[] memory es = new bytes32[](ne);
            bytes32[] memory fs = new bytes32[](nf);
            (ne, nf) = (0, 0);
            for (uint256 i = checkHead; i < end; i++) {
                bytes32 id = checkQueue[i];
                Order storage o = orders[id];
                if (_refundCheck(o)) {
                    if (o.originChainId == chainId) es[ne++] = id;
                    continue;
                }
                if (o.status != Status.Filled) continue;
                if (o.originChainId == chainId) es[ne++] = id;
                if (o.destChainId == chainId) fs[nf++] = id;
            }
            _sendCheckChunks(chainId, es, true);
            _sendCheckChunks(chainId, fs, false);
            emit ChecksSent(chainId, ne, nf);
        }
        checkHead = end;
    }

    /// @dev Up to CHECK_CHUNK ids per callback: each answer comes back as its own small reactive transaction.
    function _sendCheckChunks(uint256 chainId, bytes32[] memory ids, bool escrow) internal {
        for (uint256 s = 0; s < ids.length; s += CHECK_CHUNK) {
            uint256 n = ids.length - s < CHECK_CHUNK ? ids.length - s : CHECK_CHUNK;
            bytes32[] memory part = new bytes32[](n);
            for (uint256 i = 0; i < n; i++) part[i] = ids[s + i];
            bytes32[] memory none = new bytes32[](0);
            bytes memory payload = escrow
                ? abi.encodeWithSignature("check(address,bytes32[],bytes32[])", address(0), part, none)
                : abi.encodeWithSignature("check(address,bytes32[],bytes32[])", address(0), none, part);
            SYSTEM.requestCallbackV_1_0(
                ISystemContract.CallbackConfiguration_V_1_0({chainId: chainId, recipient: spokeOf[chainId], gasLimit: CHECK_GAS, payload: payload})
            );
        }
    }

    function _refundExpired() internal {
        uint256 len = openList.length;
        if (len == 0) return;
        uint256 steps = len < MAX_SCAN_PER_TICK ? len : MAX_SCAN_PER_TICK;
        uint256 cur = scanCursor % len;
        for (uint256 i = 0; i < steps; i++) {
            bytes32 id = openList[cur];
            Order storage o = orders[id];
            if (o.status == Status.Open && o.checks & REFUNDING == 0 && block.timestamp > uint256(o.fillDeadline) + refundGrace) {
                // Never refund on the deposit log alone: if a reorg removed the deposit, a refund
                // would pay out money that was never there. Check the origin chain first.
                o.checks |= REFUNDING;
                uint256 safeAt = uint256(o.openedAt) + checkDelay[o.originChainId];
                o.checkDue = uint64(safeAt > block.timestamp ? safeAt : block.timestamp);
                checkQueue.push(id);
            }
            cur = (cur + 1) % len;
        }
        scanCursor = cur;
    }

    function _resendStuckPayouts() internal {
        uint256 len = payoutList.length;
        if (len == 0) return;
        uint256 steps = len < MAX_RESENDS_PER_TICK ? len : MAX_RESENDS_PER_TICK;
        uint256 cur = resendCursor % len;
        for (uint256 i = 0; i < steps && gasleft() > GAS_RESERVE; i++) {
            Payout storage p = payouts[payoutList[cur]];
            if (!p.done && block.timestamp > uint256(p.sentAt) + resendAfter) _sendPayout(payoutList[cur]);
            cur = (cur + 1) % len;
        }
        resendCursor = cur;
    }

    // ---------------------------------------------------------------- views

    function chainCount() external view returns (uint256) {
        return chains.length;
    }

    function queueSizes() external view returns (uint256 open, uint256 checksPending, uint256 payoutsTotal) {
        return (openList.length, checkQueue.length - checkHead, payoutList.length);
    }

    function decisionsPending() external view returns (uint256) {
        return decisionQueue.length - decisionHead;
    }

    // ---------------------------------------------------------------- utils

    function _refundCheck(Order storage o) internal view returns (bool) {
        return o.status == Status.Open && o.checks & REFUNDING != 0;
    }

    function _validRepayChain(uint256 wanted, uint256 fallback_) internal view returns (uint256) {
        return spokeOf[wanted] != address(0) ? wanted : fallback_;
    }
}
