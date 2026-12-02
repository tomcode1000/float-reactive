// A generic ERC-7683 executor: it knows nothing about Float. Given any resolver's ResolvedOrder it
// decodes the steps, variables, payments and assumptions in the standard's language, refuses orders whose
// assumptions are not whitelisted, decides the variables, honours SpendsERC20 / TimingBounds /
// RevertPolicy, builds call data from framed values, and executes each step on its chain.
// Spec: https://eips.ethereum.org/EIPS/eip-7683 (Draft) and ERC-7930 interoperable addresses.
const { ethers } = require("ethers");

const coder = ethers.AbiCoder.defaultAbiCoder();
const STEP = new ethers.Interface(["function Call(bytes target, bytes4 selector, bytes[] arguments, bytes[] attributes)"]);
const VAR = new ethers.Interface([
  "function PaymentRecipient()",
  "function PaymentChain()",
  "function StepCaller(uint256 stepIdx)",
  "function ExecutionOutput(string field, uint256 stepIdx)",
]);
const PAY = new ethers.Interface(["function ERC20(bytes token, bytes sender, bytes amountFormula, uint256 recipientVarIdx, uint256 onStepIdx, uint256 estimatedDelaySeconds)"]);
const ATTR = new ethers.Interface([
  "function SpendsERC20(bytes token, bytes amountFormula, bytes spender, bytes recipient)",
  "function SpendsGas(bytes amountFormula)",
  "function TimingBounds(string field, bytes lowerBound, bytes upperBound)",
  "function NeedsStep(uint256 stepIdx)",
  "function NeedsVariable(uint256 varIdx)",
  "function RevertPolicy(string policy, bytes expectedReason)",
]);
const FORMULA = new ethers.Interface(["function Constant(uint256 val)", "function Variable(uint256 varIdx)"]);
const RESOLVER_ABI = [
  "function resolve(bytes payload) view returns (tuple(bytes[] steps, bytes[] variables, bytes[] payments, tuple(string name, bytes data)[] assumptions))",
];
const DYN_PREFIX =
  "0x" + "0000000000000000000000000000000000000000000000000000000000000040" + "0000000000000000000000000000000000000000000000000000000000000060" + "0".repeat(64);

/** ERC-7930: 0x0001 | chainType(2) | refLen(1) | ref | addrLen(1) | addr. Only eip155 (0x0000) is supported here. */
function parseInterop(hex) {
  const b = ethers.getBytes(hex);
  if (b[0] !== 0 || b[1] !== 1) throw new Error("ERC-7930: unsupported version");
  if (b[2] !== 0 || b[3] !== 0) throw new Error("ERC-7930: only eip155 chains supported");
  const refLen = b[4];
  let chainId = 0n;
  for (let i = 0; i < refLen; i++) chainId = (chainId << 8n) | BigInt(b[5 + i]);
  const addrLen = b[5 + refLen];
  const address = addrLen ? ethers.getAddress(ethers.hexlify(b.slice(6 + refLen, 6 + refLen + addrLen))) : null;
  return { chainId, address };
}

function interop(chainId, address) {
  let ref = BigInt(chainId).toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return ethers.concat(["0x00010000", ethers.toBeHex(ref.length / 2, 1), "0x" + ref, "0x14", address]);
}

/** Framed ABI encoding -> { dynamic, encoding } (spec: "Values and Encoding"). */
function unframe(framed) {
  const hex = ethers.hexlify(framed);
  if (hex.startsWith(DYN_PREFIX)) return { dynamic: true, encoding: "0x" + hex.slice(DYN_PREFIX.length) };
  const bytes = ethers.getBytes(hex);
  return { dynamic: false, encoding: ethers.hexlify(bytes.slice(32, bytes.length - 32)) };
}

const frame = (type, value) => coder.encode(["string", type], ["", value]);

/** selector ++ ABI-encoded args, from a list of framed values (static -> head; dynamic -> offset + tail). */
function buildCalldata(selector, framedArgs) {
  const parts = framedArgs.map(unframe);
  const headSize = parts.reduce((s, p) => s + (p.dynamic ? 32 : ethers.dataLength(p.encoding)), 0);
  const heads = [];
  const tails = [];
  let offset = headSize;
  for (const p of parts) {
    if (p.dynamic) {
      heads.push(ethers.toBeHex(offset, 32));
      tails.push(p.encoding);
      offset += ethers.dataLength(p.encoding);
    } else heads.push(p.encoding);
  }
  return ethers.concat([selector, ...heads, ...tails]);
}

function formulaValue(f, vars) {
  const d = FORMULA.parseTransaction({ data: f });
  if (d.name === "Constant") return d.args.val;
  return BigInt(unframe(vars[Number(d.args.varIdx)]).encoding);
}

/** Decode a ResolvedOrder into plain objects. */
function decodeOrder(r) {
  const steps = r.steps.map((s) => {
    const c = STEP.parseTransaction({ data: s });
    const attributes = c.args.attributes.map((a) => {
      const p = ATTR.parseTransaction({ data: a });
      return { name: p.name, args: p.args };
    });
    return { target: parseInterop(c.args.target), targetRaw: c.args.target, selector: c.args.selector, arguments: [...c.args.arguments], attributes };
  });
  const variables = r.variables.map((v) => {
    const p = VAR.parseTransaction({ data: v });
    return { role: p.name, args: p.args };
  });
  const payments = r.payments.map((p) => {
    const d = PAY.parseTransaction({ data: p });
    return {
      kind: d.name,
      token: parseInterop(d.args.token),
      sender: parseInterop(d.args.sender),
      amountFormula: d.args.amountFormula,
      recipientVarIdx: Number(d.args.recipientVarIdx),
      onStepIdx: Number(d.args.onStepIdx),
      estimatedDelaySeconds: Number(d.args.estimatedDelaySeconds),
    };
  });
  const assumptions = r.assumptions.map((a) => ({ name: a.name, data: a.data }));
  return { steps, variables, payments, assumptions };
}

/**
 * Resolve and fill an order with no protocol knowledge.
 * @param resolver  ethers Contract for the resolver (any chain; resolution is eth_call)
 * @param payload   opaque order payload
 * @param opts.signerFor(chainId) -> ethers Signer on that chain
 * @param opts.paymentRecipient   where this solver wants to be paid
 * @param opts.assumptionValidators { [name]: async (data, ctx) => boolean }  // the whitelist
 */
async function resolveAndFill(resolver, payload, opts) {
  const order = decodeOrder(await resolver.resolve(payload));

  // 1. Every named assumption must be whitelisted and must validate.
  for (const a of order.assumptions) {
    const v = opts.assumptionValidators[a.name];
    if (!v) return { status: "refused", reason: `assumption not whitelisted: ${a.name}`, order };
    if (!(await v(a.data, opts))) return { status: "refused", reason: `assumption failed: ${a.name}`, order };
  }

  // 2. Decide variables.
  const vars = order.variables.map((v) => {
    if (v.role === "PaymentRecipient") return frame("address", opts.paymentRecipient);
    throw new Error(`variable role not supported by this executor: ${v.role}`);
  });

  // 3. Execute steps in order.
  const txs = [];
  for (const step of order.steps) {
    const signer = await opts.signerFor(step.target.chainId);
    const now = BigInt((await signer.provider.getBlock("latest")).timestamp);
    const policies = [];
    for (const at of step.attributes) {
      if (at.name === "SpendsERC20") {
        const token = parseInterop(at.args.token);
        const spender = parseInterop(at.args.spender);
        const amount = formulaValue(at.args.amountFormula, vars);
        const erc20 = new ethers.Contract(token.address, ["function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"], signer);
        const me = await signer.getAddress();
        if ((await erc20.balanceOf(me)) < amount) return { status: "refused", reason: "insufficient token balance for SpendsERC20", order };
        if ((await erc20.allowance(me, spender.address)) < amount) await (await erc20.approve(spender.address, ethers.MaxUint256)).wait();
      } else if (at.name === "TimingBounds") {
        if (at.args.field !== "block.timestamp") throw new Error(`timing field not supported: ${at.args.field}`);
        if (at.args.upperBound !== "0x" && now > formulaValue(at.args.upperBound, vars)) return { status: "aborted", reason: "past TimingBounds upper bound", order };
        if (at.args.lowerBound !== "0x" && now < formulaValue(at.args.lowerBound, vars)) return { status: "waiting", reason: "before TimingBounds lower bound", order };
      } else if (at.name === "RevertPolicy") {
        policies.push({ policy: at.args.policy, prefix: ethers.hexlify(at.args.expectedReason) });
      }
    }
    const args = step.arguments.map((a) => (ethers.dataLength(a) === 32 ? vars[Number(BigInt(a))] : a));
    const data = buildCalldata(step.selector, args);
    // Simulate first: a revert is only acceptable if a RevertPolicy names it.
    try {
      await signer.call({ to: step.target.address, data });
    } catch (e) {
      const reason = e.data || (e.info && e.info.error && e.info.error.data) || "0x";
      const p = policies.find((x) => ethers.hexlify(reason).startsWith(x.prefix));
      if (p && p.policy === "abort") return { status: "aborted", reason: `revert policy abort (${p.prefix})`, order };
      if (p && p.policy === "ignore") continue;
      throw e;
    }
    const tx = await signer.sendTransaction({ to: step.target.address, data });
    txs.push(await tx.wait());
  }
  return { status: "filled", order, txs };
}

module.exports = { RESOLVER_ABI, parseInterop, interop, unframe, frame, buildCalldata, decodeOrder, resolveAndFill };
