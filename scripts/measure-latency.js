#!/usr/bin/env node
// Measures the full loop for every order on the live deployment, from on-chain records only:
//
//   Opened (origin chain) -> Filled (destination chain) -> hub OrderFilled + PayoutSent (Lasna)
//   -> Paid (repay chain)
//
// Legs reported per order (block timestamps, seconds):
//   fillToHub    destination fill block -> Lasna block where the hub reacted
//   hubToPaid    Lasna reaction -> repay-chain block where the spoke paid the solver
//   fillToRepay  the whole loop the solver waits for (the number that matters)
// Plus how often the solver was repaid on the chain it asked for (netting).
//
// Usage: node scripts/measure-latency.js
// Writes docs/runs/latency-<date>.json (every order, with tx links) and docs/runs/latency-summary.json.
// --tag <name> writes latency-<date>-<name>.json and latency-summary-<name>.json instead, so separate runs
// never overwrite each other's evidence.
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, provider, contract, loadDeployments } = require("./lib/chains");

const tagIdx = process.argv.indexOf("--tag");
const TAG = tagIdx > 0 ? process.argv[tagIdx + 1] : null;
// --since-minutes N: scan only the last N minutes of blocks instead of everything since deployment.
const sinceIdx = process.argv.indexOf("--since-minutes");
const SINCE_MIN = sinceIdx > 0 ? Number(process.argv[sinceIdx + 1]) : null;
const BLOCKS_PER_MIN = { base: 300, unichain: 60, lasna: 60 };

async function logs(c, filter, fromBlock, step) {
  const head = await c.runner.provider.getBlockNumber();
  const out = [];
  for (let b = fromBlock; b <= head; b += step) out.push(...(await c.queryFilter(filter, b, Math.min(head, b + step - 1))));
  return out;
}

function stats(xs) {
  const a = [...xs].sort((x, y) => x - y);
  if (!a.length) return null;
  const q = (p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  return { n: a.length, min: a[0], median: q(0.5), p90: q(0.9), p95: q(0.95), max: a[a.length - 1], mean: +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(2) };
}

async function main() {
  const d = loadDeployments();
  const P = { base: provider("base"), unichain: provider("unichain"), lasna: provider("lasna") };
  const spokes = { base: contract("FloatSpoke", d.spokeBase.address, P.base), unichain: contract("FloatSpoke", d.spokeUnichain.address, P.unichain) };
  const hub = contract("FloatHub", d.hub.address, P.lasna);
  const keyOf = { [CHAINS.base.chainId]: "base", [CHAINS.unichain.chainId]: "unichain" };

  const tsCache = {};
  const ts = async (k, n) => {
    const id = `${k}:${n}`;
    if (!(id in tsCache)) tsCache[id] = (await P[k].getBlock(n)).timestamp;
    return tsCache[id];
  };

  console.log("Reading events...");
  const opened = {}, filled = {}, paid = {};
  for (const k of ["base", "unichain"]) {
    let from = d[k === "base" ? "spokeBase" : "spokeUnichain"].block;
    if (SINCE_MIN) from = Math.max(from, (await P[k].getBlockNumber()) - SINCE_MIN * BLOCKS_PER_MIN[k]);
    const step = CHAINS[k].logRange;
    for (const e of await logs(spokes[k], spokes[k].filters.Opened(), from, step)) opened[e.args.orderId] = { k, e };
    for (const e of await logs(spokes[k], spokes[k].filters.Filled(), from, step)) filled[e.args.orderId] = { k, e };
    for (const e of await logs(spokes[k], spokes[k].filters.Paid(), from, step)) paid[e.args.payoutId] = { k, e };
  }
  const hubFilled = {};
  const hubFrom = SINCE_MIN ? Math.max(d.hub.block, (await P.lasna.getBlockNumber()) - SINCE_MIN * BLOCKS_PER_MIN.lasna) : d.hub.block;
  for (const e of await logs(hub, hub.filters.OrderFilled(), hubFrom, CHAINS.lasna.logRange)) hubFilled[e.args.orderId] = e;
  const payoutsByOrder = {};
  for (const e of await logs(hub, hub.filters.PayoutSent(), hubFrom, CHAINS.lasna.logRange)) {
    if (e.args.reason !== 0n) continue; // solver repayments only
    (payoutsByOrder[e.args.orderId] ||= []).push(e);
  }

  // Wall clock (optional): when the solver submitted each fill, and when each payout was first seen.
  const readJsonl = (re) => fs.readdirSync(path.join(ROOT, "docs", "runs")).filter((f) => re.test(f))
    .flatMap((f) => fs.readFileSync(path.join(ROOT, "docs", "runs", f), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)));
  const submitted = {};
  for (const r of readJsonl(/^solver-\d{4}-\d{2}-\d{2}\.jsonl$/)) submitted[r.orderId] = r.seenAt;
  const paidSeen = {};
  for (const r of readJsonl(/^paid-seen-.*\.jsonl$/)) paidSeen[r.payoutId] = r.seenAt;

  const rows = [];
  for (const [id, f] of Object.entries(filled)) {
    const h = hubFilled[id];
    const ps = payoutsByOrder[id] || [];
    const done = ps.map((p) => ({ p, paid: paid[p.args.payoutId] })).filter((x) => x.paid);
    if (!h || !done.length || done.length !== ps.length) continue;
    const fillT = await ts(f.k, f.e.blockNumber);
    const hubT = await ts("lasna", h.blockNumber);
    let lastPaidT = 0;
    let onChosen = 0n, elsewhere = 0n;
    for (const x of done) {
      const t = await ts(x.paid.k, x.paid.e.blockNumber);
      if (t > lastPaidT) lastPaidT = t;
      if (x.p.args.chainId === h.args.repayChainId) onChosen += x.p.args.amount;
      else elsewhere += x.p.args.amount;
    }
    const o = opened[id];
    rows.push({
      orderId: id,
      route: o ? `${o.k} -> ${f.k}` : `? -> ${f.k}`,
      instant: h.args.instant,
      openTx: o ? CHAINS[o.k].txUrl(o.e.transactionHash) : null,
      fillTx: CHAINS[f.k].txUrl(f.e.transactionHash),
      hubTx: CHAINS.lasna.txUrl(h.transactionHash),
      paidTx: done.map((x) => CHAINS[x.paid.k].txUrl(x.paid.e.transactionHash)),
      openToFill: o ? fillT - (await ts(o.k, o.e.blockNumber)) : null,
      fillToHub: hubT - fillT,
      hubToPaid: lastPaidT - hubT,
      fillToRepay: lastPaidT - fillT,
      repaidOnChosenChain: elsewhere === 0n,
      repayChain: keyOf[h.args.repayChainId], // where the solver asked to be repaid
      paidOn: [...new Set(done.map((x) => x.paid.k))].join("+"), // where it actually was
      paidTo: [...new Set(done.map((x) => x.p.args.to))].join("+"), // who was paid
      wallFillToRepay: submitted[id] && done.every((x) => paidSeen[x.p.args.payoutId])
        ? +((Math.max(...done.map((x) => paidSeen[x.p.args.payoutId])) - submitted[id]) / 1000).toFixed(1)
        : null, // fill submitted -> repayment seen, this machine's clock
    });
  }
  const instant = rows.filter((r) => r.instant);
  const summary = {
    generatedAt: new Date().toISOString(),
    deployment: { hub: d.hub.address, spokeBase: d.spokeBase.address, spokeUnichain: d.spokeUnichain.address },
    orders: instant.length,
    fillToRepaySeconds: stats(instant.map((r) => r.fillToRepay)),
    fillToHubSeconds: stats(instant.map((r) => r.fillToHub)),
    hubToPaidSeconds: stats(instant.map((r) => r.hubToPaid)),
    openToFillSeconds: stats(instant.filter((r) => r.openToFill !== null).map((r) => r.openToFill)),
    wallFillToRepaySeconds: stats(instant.filter((r) => r.wallFillToRepay !== null).map((r) => r.wallFillToRepay)),
    repaidOnChosenChainShare: instant.length ? +(instant.filter((r) => r.repaidOnChosenChain).length / instant.length).toFixed(3) : null,
    note: "Block timestamps have 1-second resolution, and each chain keeps its own clock: Lasna's runs about a second behind the L2s, so the per-leg split (fillToHub, hubToPaid) carries ~1 s of skew and can read negative. fillToRepay compares the destination's and the repay chain's clocks (both L2s) and is the reliable end-to-end number. Only INSTANT orders whose every repayment payout was confirmed by a Paid event are counted.",
  };
  const date = new Date().toISOString().slice(0, 10);
  const sfx = TAG ? `-${TAG}` : "";
  fs.writeFileSync(path.join(ROOT, "docs", "runs", `latency-${date}${sfx}.json`), JSON.stringify({ summary, orders: rows }, null, 2) + "\n");
  fs.writeFileSync(path.join(ROOT, "docs", "runs", `latency-summary${sfx}.json`), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
