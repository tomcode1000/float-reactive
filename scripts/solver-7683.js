#!/usr/bin/env node
// A programmable ERC-7683 solver on the live deployment. It contains no Float fill logic: for each new
// order it builds the opaque payload, calls the resolver with eth_call, and hands the result to the
// generic executor (scripts/lib/erc7683.js), which validates the whitelisted assumptions and executes
// the resolved steps. Payment goes to --pay-to (default: the solver's own address).
//
// Usage: node scripts/solver-7683.js [--pay-to 0x...] [--poll-ms 700] [--max 0]
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, wallet, provider, contract, loadDeployments, ethers } = require("./lib/chains");
const X = require("./lib/erc7683");
const { floatValidators } = require("./lib/float-assumptions");

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const POLL_MS = Number(arg("--poll-ms", "700"));
const MAX = Number(arg("--max", "0"));
const LOG = path.join(ROOT, "docs", "runs", `solver-7683-${new Date().toISOString().slice(0, 10)}.jsonl`);
const ORDER_T = "tuple(uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8)";

async function main() {
  const d = loadDeployments();
  if (!d.resolverBase) throw new Error("Deploy the resolvers first: node scripts/deploy-erc7683.js");
  const keyOf = { [CHAINS.base.chainId]: "base", [CHAINS.unichain.chainId]: "unichain" };
  const signers = { base: wallet("SOLVER_KEY", "base"), unichain: wallet("SOLVER_KEY", "unichain") };
  const payTo = arg("--pay-to", signers.base.address);
  const resolverFor = { base: contract("FloatResolver", d.resolverBase.address, provider("base")), unichain: contract("FloatResolver", d.resolverUnichain.address, provider("unichain")) };
  const opts = {
    signerFor: async (chainId) => signers[keyOf[chainId]],
    paymentRecipient: payTo,
    assumptionValidators: floatValidators(async (chainId) => provider(keyOf[chainId])),
  };
  const sides = {
    base: { spoke: contract("FloatSpoke", d.spokeBase.address, provider("base")), from: d.spokeBase.block, chainId: CHAINS.base.chainId },
    unichain: { spoke: contract("FloatSpoke", d.spokeUnichain.address, provider("unichain")), from: d.spokeUnichain.block, chainId: CHAINS.unichain.chainId },
  };
  console.log(`ERC-7683 solver ${signers.base.address}, paid to ${payTo}; log ${path.relative(ROOT, LOG)}`);
  const seen = new Set();
  let done = 0;
  for (;;) {
    for (const [k, s] of Object.entries(sides)) {
      try {
        const head = await s.spoke.runner.getBlockNumber();
        const logs = [];
        while (s.from <= head) {
          const to = Math.min(head, s.from + CHAINS[k].logRange - 1);
          logs.push(...(await s.spoke.queryFilter(s.spoke.filters.Opened(), s.from, to)));
          s.from = to + 1;
        }
        for (const l of logs) {
          if (seen.has(l.args.orderId)) continue;
          seen.add(l.args.orderId);
          const p = [s.chainId, await s.spoke.getAddress(), l.args.nonce, l.args.user, l.args.recipient, l.args.destChainId, l.args.amountIn, l.args.amountOut, l.args.fillDeadline, l.args.mode];
          const payload = ethers.AbiCoder.defaultAbiCoder().encode([ORDER_T], [p]);
          // Resolve on the destination chain's resolver (any resolver deployment gives the same answer).
          const destKey = keyOf[l.args.destChainId];
          const t0 = Date.now();
          const res = await X.resolveAndFill(resolverFor[destKey], payload, opts);
          const rec = { orderId: l.args.orderId, origin: k, dest: destKey, status: res.status, reason: res.reason || null, assumptions: res.order ? res.order.assumptions.map((a) => a.name) : [], payment: res.order ? { amount: res.order.payments[0] && res.order.payments[0].amountFormula, estimatedDelaySeconds: res.order.payments[0] && res.order.payments[0].estimatedDelaySeconds } : null, fillTx: res.txs && res.txs[0] ? res.txs[0].hash : null, ms: Date.now() - t0, at: Date.now() };
          fs.appendFileSync(LOG, JSON.stringify(rec) + "\n");
          console.log(`${res.status} ${l.args.orderId.slice(0, 10)} ${k}->${destKey}${res.reason ? " (" + res.reason + ")" : ""}${rec.fillTx ? " " + CHAINS[destKey].txUrl(rec.fillTx) : ""}`);
          if (res.status === "filled" && MAX && ++done >= MAX) return;
        }
      } catch (e) {
        console.log(`scan error (${k}): ${e.shortMessage || e.message}`);
      }
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
