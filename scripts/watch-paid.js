#!/usr/bin/env node
// Wall-clock side of the latency measurement: polls both spokes for Paid events and records, on this
// machine's clock, when each payout was first seen. With the solver log (when each fill was submitted),
// measure-latency.js reports what a solver actually waits: fill submitted -> repayment visible.
// Polling every --poll-ms adds up to that much (plus public-RPC lag) to every reading.
//
// Usage: node scripts/watch-paid.js [--poll-ms 400]
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, provider, contract, loadDeployments } = require("./lib/chains");

const i = process.argv.indexOf("--poll-ms");
const POLL = i > 0 ? Number(process.argv[i + 1]) : 400;
const LOG = path.join(ROOT, "docs", "runs", `paid-seen-${new Date().toISOString().slice(0, 10)}.jsonl`);

async function main() {
  const d = loadDeployments();
  const sides = ["base", "unichain"].map((k) => {
    const c = contract("FloatSpoke", d[k === "base" ? "spokeBase" : "spokeUnichain"].address, provider(k));
    return { k, c, from: null };
  });
  for (const s of sides) s.from = (await s.c.runner.getBlockNumber()) + 1;
  const seen = new Set();
  console.log(`watching Paid on both spokes every ${POLL} ms -> ${path.relative(ROOT, LOG)}`);
  for (;;) {
    for (const s of sides) {
      try {
        const head = await s.c.runner.getBlockNumber();
        while (s.from <= head) {
          const to = Math.min(head, s.from + CHAINS[s.k].logRange - 1);
          for (const e of await s.c.queryFilter(s.c.filters.Paid(), s.from, to)) {
            if (seen.has(e.args.payoutId)) continue;
            seen.add(e.args.payoutId);
            fs.appendFileSync(LOG, JSON.stringify({ payoutId: e.args.payoutId, chain: s.k, to: e.args.to, amount: e.args.amount.toString(), tx: e.transactionHash, seenAt: Date.now() }) + "\n");
          }
          s.from = to + 1;
        }
      } catch (e) {
        /* public RPC hiccup: try again next round */
      }
    }
    await new Promise((r) => setTimeout(r, POLL));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
