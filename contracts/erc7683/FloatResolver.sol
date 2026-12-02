// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IResolver, IStep, IVariableRole, IPayment, IAttribute, IFormula} from "./IERC7683.sol";
import {FloatTypes} from "../FloatTypes.sol";
import {FloatSpoke} from "../FloatSpoke.sol";

/// @title FloatResolver
/// @notice ERC-7683 resolver for Float orders. Solvers call `resolve(payload)` off-chain (eth_call) and get
/// back, in the standard's general-purpose language, everything needed to fill a Float order without any
/// Float-specific code: the fill step, the variable they decide (where to be paid), the payment they
/// receive with its estimated delay, and the named assumptions this resolver cannot check by itself.
///
/// Payload: `abi.encode(FloatTypes.OrderParams)`, i.e. the fields of the origin spoke's `Opened` event plus
/// the origin chain and spoke. The order id is the hash of these fields on every chain.
///
/// What the resolved order says:
///  - variable 0: PaymentRecipient
///  - step 0: Call the destination spoke's `fill(order, repayChainId = destination, repayTo = variable 0)`,
///    spending `amountOut` of the destination token, before `fillDeadline`, aborting if someone filled first
///    or the deadline passed
///  - payment 0: `amountIn` of the destination token, from the destination spoke, to variable 0, on step 0,
///    estimated delay = measured repayment time (INSTANT) or the finality check delay (SAFE)
///  - assumptions: the origin deposit exists; payment may be split across chains (netting); INSTANT
///    repayment is provisional until checked; Reactive Network delivers logs and callbacks
contract FloatResolver is IResolver {
    struct ChainInfo {
        address spoke;
        address token;
    }

    // Assumption names. Solvers whitelist these after reading docs/ERC7683.md.
    string public constant A_ORIGIN_ESCROW = "float.origin-escrow";
    string public constant A_NETTING = "float.netting";
    string public constant A_PROVISIONAL = "float.provisional-repayment";
    string public constant A_REACTIVE = "reactive.delivery";

    address public owner;
    mapping(uint256 => ChainInfo) public chainInfo;
    /// @notice Estimated seconds from fill to payment: INSTANT orders (measured p95 on testnet), SAFE orders.
    uint256 public instantDelaySeconds = 3;
    uint256 public safeDelaySeconds = 900;

    error NotOwner();
    error UnknownChain(uint256 chainId);
    error BadOrder();

    constructor() {
        owner = msg.sender;
    }

    function setChain(uint256 chainId, address spoke, address token) external {
        if (msg.sender != owner) revert NotOwner();
        chainInfo[chainId] = ChainInfo(spoke, token);
    }

    function setDelays(uint256 instant, uint256 safe_) external {
        if (msg.sender != owner) revert NotOwner();
        instantDelaySeconds = instant;
        safeDelaySeconds = safe_;
    }

    /// @notice Convenience for order feeds: the payload for an order.
    function payloadOf(FloatTypes.OrderParams calldata p) external pure returns (bytes memory) {
        return abi.encode(p);
    }

    function resolve(bytes calldata payload) external view returns (ResolvedOrder memory r) {
        FloatTypes.OrderParams memory p = abi.decode(payload, (FloatTypes.OrderParams));
        ChainInfo memory dst = chainInfo[p.destChainId];
        ChainInfo memory src = chainInfo[p.originChainId];
        if (dst.spoke == address(0)) revert UnknownChain(p.destChainId);
        if (src.spoke == address(0) || src.spoke != p.originSpoke) revert UnknownChain(p.originChainId);
        if (p.amountIn == 0 || p.amountOut == 0 || p.amountOut > p.amountIn || p.mode > 1 || p.recipient == address(0)) {
            revert BadOrder();
        }

        bytes memory dstSpoke = interop(p.destChainId, dst.spoke);
        bytes memory dstToken = interop(p.destChainId, dst.token);

        // ---- variable 0: where the solver wants to be paid
        r.variables = new bytes[](1);
        r.variables[0] = abi.encodeCall(IVariableRole.PaymentRecipient, ());

        // ---- step 0: fill(order, repayChainId, repayTo)
        bytes[] memory args = new bytes[](3);
        args[0] = abi.encode("", p); // framed constant: the order (a static tuple)
        args[1] = abi.encode("", p.destChainId); // framed constant: repay on the chain the solver spends on
        args[2] = abi.encode(uint256(0)); // variable index 0: PaymentRecipient

        bytes[] memory attrs = new bytes[](4);
        attrs[0] = abi.encodeCall(
            IAttribute.SpendsERC20, (dstToken, abi.encodeCall(IFormula.Constant, (p.amountOut)), dstSpoke, interop(p.destChainId, p.recipient))
        );
        attrs[1] = abi.encodeCall(IAttribute.TimingBounds, ("block.timestamp", bytes(""), abi.encodeCall(IFormula.Constant, (uint256(p.fillDeadline)))));
        attrs[2] = abi.encodeCall(IAttribute.RevertPolicy, ("abort", abi.encodeWithSelector(FloatSpoke.AlreadyFilled.selector)));
        attrs[3] = abi.encodeCall(IAttribute.RevertPolicy, ("abort", abi.encodeWithSelector(FloatSpoke.DeadlinePassed.selector)));

        r.steps = new bytes[](1);
        r.steps[0] = abi.encodeCall(IStep.Call, (dstSpoke, fillSelector(), args, attrs));

        // ---- payment 0: amountIn, paid by the destination spoke (when its escrow covers it; see A_NETTING)
        r.payments = new bytes[](1);
        r.payments[0] = abi.encodeCall(
            IPayment.ERC20,
            (dstToken, dstSpoke, abi.encodeCall(IFormula.Constant, (p.amountIn)), 0, 0, p.mode == FloatTypes.MODE_INSTANT ? instantDelaySeconds : safeDelaySeconds)
        );

        // ---- what this resolver cannot check by itself
        bytes32 id = FloatTypes.orderId(p);
        r.assumptions = new Assumption[](p.mode == FloatTypes.MODE_INSTANT ? 4 : 3);
        // The deposit lives on another chain: check escrowed(orderId) == amountIn on the origin spoke.
        r.assumptions[0] = Assumption(A_ORIGIN_ESCROW, abi.encode(interop(p.originChainId, src.spoke), id, p.amountIn));
        // Payment lands on the destination when its pooled escrow covers it; any remainder is paid on the
        // origin chain in the same token, to the same recipient. The total is always amountIn.
        r.assumptions[1] = Assumption(A_NETTING, abi.encode(interop(p.originChainId, src.token), interop(p.originChainId, src.spoke)));
        // Reactive Network delivers the spokes' logs to the hub and the hub's callbacks to the spokes.
        r.assumptions[2] = Assumption(A_REACTIVE, abi.encode(src.spoke, dst.spoke));
        if (p.mode == FloatTypes.MODE_INSTANT) {
            // Repaid within seconds, then checked after each chain's safe delay; if the fill is reorged
            // away the amount becomes a debt cleared from repayTo's next repayments.
            r.assumptions[3] = Assumption(A_PROVISIONAL, abi.encode(safeDelaySeconds));
        }
    }

    function fillSelector() public pure returns (bytes4) {
        return bytes4(keccak256("fill((uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8),uint256,address)"));
    }

    /// @notice ERC-7930 interoperable address for an EVM account: version 1, chain type eip155 (0x0000),
    /// the chain id as a minimal big-endian byte string, then the 20-byte address.
    function interop(uint256 chainId, address account) public pure returns (bytes memory) {
        uint256 len;
        for (uint256 x = chainId; x > 0; x >>= 8) len++;
        if (len == 0) len = 1;
        bytes memory ref = new bytes(len);
        uint256 v = chainId;
        for (uint256 i = len; i > 0; i--) {
            ref[i - 1] = bytes1(uint8(v));
            v >>= 8;
        }
        return bytes.concat(hex"00010000", bytes1(uint8(len)), ref, bytes1(uint8(20)), bytes20(account));
    }
}
