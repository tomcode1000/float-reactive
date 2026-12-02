#!/usr/bin/env node
// Capital-efficiency eval on real Across order flow (saved from the public Across API on 2026-12-02).
//
// Questions it answers, with the assumptions written next to each:
//  1. How concentrated is solver (relayer) volume today?
//  2. With the same small bankroll, how many real orders can a newcomer serve when repayment takes
//     ~90 min (Across), ~2 min (fast messaging) or a few seconds (Float)?
//  3. How often could a solver be repaid on the chain it just spent on (netting), matching token to token?
//
// Usage: node scripts/eval-capital.js [--float-seconds N]
// Writes docs/runs/eval-capital.json. The Float repayment time defaults to the live median in
// docs/runs/latency-summary.json when present, otherwise 3 s (marked as a target, not a measurement).
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "docs", "runs", "across-2026-12-02");
const rows = JSON.parse(fs.readFileSync(path.join(DIR, "across-deposits-filled-page1.json"), "utf8"));

const ts = (s) => Date.parse(s) / 1000;
const price = (r) => Number(r.inputPriceUsd || r.outputPriceUsd || 0);
function usd(r) {
  const p = price(r);
  if (!p) return null;
  const a = BigInt(r.inputAmount);
  const dec = p > 100 || a > 10n ** 14n ? 18 : 6; // ETH-like (18) vs USDC/USDT-like (6)
  return (Number(a) / 10 ** dec) * p;
}
const tokenClass = (r) => (price(r) > 100 ? "ETH" : "USD");

const orders = rows
  .filter((r) => r.depositBlockTimestamp && usd(r) !== null)
  .map((r) => ({
    t: ts(r.depositBlockTimestamp),
    fillT: r.fillBlockTimestamp ? ts(r.fillBlockTimestamp) : null,
    usd: usd(r),
    origin: r.originChainId,
    dest: r.destinationChainId,
    relayer: (r.relayer || "").toLowerCase(),
    cls: tokenClass(r),
  }))
  .sort((a, b) => a.t - b.t);

const windowMin = (orders[orders.length - 1].t - orders[0].t) / 60;
const total = orders.reduce((s, o) => s + o.usd, 0);

// ---- 1. concentration
const byRelayer = new Map();
for (const o of orders) byRelayer.set(o.relayer, (byRelayer.get(o.relayer) || 0) + o.usd);
const ranked = [...byRelayer.entries()].sort((a, b) => b[1] - a[1]);
const share = (n) => ranked.slice(0, n).reduce((s, [, v]) => s + v, 0) / total;
const lat = orders.filter((o) => o.fillT).map((o) => o.fillT - o.t).sort((a, b) => a - b);
const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];

// ---- 2. newcomer bankroll simulation
// Assumptions: the newcomer wins every order it can afford at that moment (best case for it under
// every regime alike), funds are fungible across chains, and repayment arrives `delay` seconds after
// the fill. Only the delay differs between regimes.
function simulate(capital, delay) {
  let bal = capital;
  const pending = [];
  let n = 0;
  let vol = 0;
  for (const o of orders) {
    if (o.usd > capital) continue;
    while (pending.length && pending[0].at <= o.t) bal += pending.shift().amt;
    if (bal >= o.usd) {
      bal -= o.usd;
      pending.push({ at: o.t + delay, amt: o.usd });
      pending.sort((a, b) => a.at - b.at);
      n++;
      vol += o.usd;
    }
  }
  return { orders: n, volumeUsd: Math.round(vol), shareOfOrders: +(n / orders.length).toFixed(3) };
}

let floatSeconds = 3;
let floatSource = "target (not yet measured live)";
const latFile = path.join(__dirname, "..", "docs", "runs", "latency-summary.json");
if (fs.existsSync(latFile)) {
  const l = JSON.parse(fs.readFileSync(latFile, "utf8"));
  if (l.fillToRepaySeconds && l.fillToRepaySeconds.median) {
    floatSeconds = l.fillToRepaySeconds.median;
    floatSource = `live median over ${l.orders} testnet orders (docs/runs/latency-summary.json)`;
  }
}
const argi = process.argv.indexOf("--float-seconds");
if (argi > 0) {
  floatSeconds = Number(process.argv[argi + 1]);
  floatSource = "command-line override";
}

const regimes = [
  { name: "Across (~90 min repayment cycle)", delay: 5400 },
  { name: "Fast messaging (~2 min, deBridge-like)", delay: 120 },
  { name: `Float (${floatSeconds} s)`, delay: floatSeconds },
];
const bankrolls = [100, 1000, 10000];
const sim = bankrolls.map((c) => ({ capitalUsd: c, results: regimes.map((r) => ({ regime: r.name, ...simulate(c, r.delay) })) }));

// ---- 3. netting, token-matched
// Each chain's spoke holds escrow from orders that START there. A solver asks to be repaid on the
// order's destination (where it spent). It is paid there if that chain holds enough escrow of the
// same token class at that moment; otherwise it waits in line for that chain. We report how long.
function netting(cls) {
  const os = orders.filter((o) => o.cls === cls);
  const vault = new Map();
  const queue = new Map();
  const waits = [];
  const t0 = os.length ? os[0].t : 0;
  for (const o of os) {
    const s = o.t - t0;
    vault.set(o.origin, (vault.get(o.origin) || 0) + o.usd);
    const qo = queue.get(o.origin) || [];
    while (qo.length && vault.get(o.origin) >= qo[0].amt) {
      const w = qo.shift();
      vault.set(o.origin, vault.get(o.origin) - w.amt);
      waits.push(s - w.s);
    }
    queue.set(o.origin, qo);
    const qd = queue.get(o.dest) || [];
    if ((vault.get(o.dest) || 0) >= o.usd && qd.length === 0) {
      vault.set(o.dest, vault.get(o.dest) - o.usd);
      waits.push(0);
    } else {
      qd.push({ s, amt: o.usd });
      queue.set(o.dest, qd);
    }
  }
  const n = os.length;
  const within = (lim) => +(waits.filter((w) => w <= lim).length / n).toFixed(3);
  return { orders: n, instant: within(0), within60s: within(60), within5min: within(300) };
}

const result = {
  generatedAt: new Date().toISOString(),
  source: "Across public API, /api/deposits?status=filled, saved 2026-12-02 (docs/runs/across-2026-12-02/)",
  window: { from: new Date(orders[0].t * 1000).toISOString(), to: new Date(orders[orders.length - 1].t * 1000).toISOString(), minutes: +windowMin.toFixed(1) },
  pricedOrders: orders.length,
  volumeUsd: Math.round(total),
  concentration: {
    relayers: ranked.length,
    topRelayer: ranked[0][0],
    topRelayerShare: +share(1).toFixed(3),
    top3Share: +share(3).toFixed(3),
  },
  acrossFillLatencySeconds: { median: q(lat, 0.5), p90: q(lat, 0.9) },
  floatRepaySeconds: { value: floatSeconds, source: floatSource },
  newcomer: sim,
  nettingTokenMatched: { USD: netting("USD"), ETH: netting("ETH") },
  assumptions: [
    "The newcomer wins every order it can afford, under every regime alike; only the repayment delay changes.",
    "Funds are treated as fungible across chains in the bankroll simulation; netting is measured separately.",
    "Netting matches token class (USD stablecoins with USD stablecoins, ETH with ETH) and assumes every solver asks to be repaid on the chain it spent on.",
    "One ~37-minute window of real flow; numbers will move with other windows.",
  ],
};

fs.writeFileSync(path.join(__dirname, "..", "docs", "runs", "eval-capital.json"), JSON.stringify(result, null, 2) + "\n");

// Human-readable summary
const pct = (x) => `${(x * 100).toFixed(1)}%`;
console.log(`Across, ${result.window.minutes} min of real flow: ${result.pricedOrders} orders, $${result.volumeUsd.toLocaleString()}`);
console.log(`Top relayer: ${pct(result.concentration.topRelayerShare)} of volume; top 3: ${pct(result.concentration.top3Share)} (${result.concentration.relayers} relayers)`);
console.log(`Across fill latency: median ${result.acrossFillLatencySeconds.median}s, p90 ${result.acrossFillLatencySeconds.p90}s`);
console.log(`\nNewcomer bankroll (Float repayment = ${floatSeconds}s, ${floatSource}):`);
for (const b of sim) {
  console.log(`  $${b.capitalUsd.toLocaleString()}:`);
  for (const r of b.results) console.log(`    ${r.regime.padEnd(42)} ${String(r.orders).padStart(4)} orders  $${r.volumeUsd.toLocaleString().padStart(9)}  (${pct(r.shareOfOrders)} of all orders)`);
}
console.log(`\nRepaid on the chain the solver spent on (token-matched):`);
for (const [k, v] of Object.entries(result.nettingTokenMatched)) {
  console.log(`  ${k} (${v.orders} orders): instantly ${pct(v.instant)}, within 60s ${pct(v.within60s)}, within 5 min ${pct(v.within5min)}`);
}
