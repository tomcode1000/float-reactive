#!/usr/bin/env node
// Copies what the dashboard needs into web/data/ so web/ is self-contained (static hosting, no build step).
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const RUNS = path.join(ROOT, "docs", "runs");
const OUT = path.join(ROOT, "web", "data");
fs.mkdirSync(OUT, { recursive: true });

const read = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null);
const write = (name, obj) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj) + "\n");

// Compact real order stream for the race: time offset (s) and USD size of every priced Across order.
const rows = read(path.join(RUNS, "across-2026-12-02", "across-deposits-filled-page1.json"));
const price = (r) => Number(r.inputPriceUsd || r.outputPriceUsd || 0);
const usd = (r) => {
  const p = price(r);
  const a = BigInt(r.inputAmount);
  return (Number(a) / 10 ** (p > 100 || a > 10n ** 14n ? 18 : 6)) * p;
};
const orders = rows
  .filter((r) => r.depositBlockTimestamp && price(r))
  .map((r) => ({ t: Date.parse(r.depositBlockTimestamp) / 1000, usd: usd(r), tx: r.depositTxHash, o: r.originChainId, d: r.destinationChainId }))
  .sort((a, b) => a.t - b.t);
const t0 = orders[0].t;
write("flow.json", { source: "Across public API, saved 2026-12-02", from: new Date(t0 * 1000).toISOString(), orders: orders.map((o) => [Math.round(o.t - t0), +o.usd.toFixed(2), o.o, o.d, o.tx]) });

write("capital.json", read(path.join(RUNS, "eval-capital.json")));
write("finality.json", read(path.join(RUNS, "eval-finality.json")));
const latency = read(path.join(RUNS, "latency-summary.json"));
write("latency-summary.json", latency || { orders: 0, pending: true });
const latestLatency = fs.readdirSync(RUNS).filter((f) => /^latency-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().pop();
write("latency-orders.json", latestLatency ? read(path.join(RUNS, latestLatency)).orders.slice(-50).reverse() : []);
write("deployments.json", read(path.join(ROOT, "deployments", "testnet.json")) || { pending: true });
write("tests.json", read(path.join(ROOT, "docs", "assets", "test-summary.json")));
write("docs-check.json", read(path.join(ROOT, "docs", "assets", "docs-check.json")));
write("coverage.json", read(path.join(ROOT, "docs", "assets", "coverage-summary.json")));
write("latency-summary-erc7683.json", read(path.join(RUNS, "latency-summary-erc7683.json")) || { orders: 0 });
const erc = read(path.join(RUNS, "latency-2026-12-02-erc7683.json"));
write("latency-orders-erc7683.json", erc ? erc.orders : []);
const bench = read(path.join(RUNS, "latency-2026-12-03-bench.json"));
write("latency-orders-bench.json", bench ? bench.orders : []);
write("latency-summary-bench.json", bench ? bench.summary : { orders: 0 });
write("chains.json", read(path.join(RUNS, "chains-2026-12-02.json")));

// One real order, step by step, for the no-wallet replay: the netted order from the 2026-12-02 live run
// (also the "one full loop" table in the README). The check and OrderFinal transactions come from the
// hub's ChecksSent / OrderFinal events of that run (README, Live on testnet).
const live = latestLatency ? read(path.join(RUNS, latestLatency)).orders : [];
const pick = live.find((r) => r.orderId.startsWith("0xd4f40178")) || live.find((r) => r.repaidOnChosenChain) || live[0];
if (pick) {
  write("replay.json", {
    orderId: pick.orderId,
    route: pick.route,
    source: `docs/runs/${latestLatency}`,
    steps: [
      { key: "open", chain: "base", title: "A user locks fUSD on Base", detail: "Opened: the order is escrowed in the Base spoke.", tx: pick.openTx, t: -(pick.openToFill || 0) },
      { key: "fill", chain: "unichain", title: "A solver pays the user on Unichain", detail: "Filled: from the solver's own balance, asking to be repaid on Unichain.", tx: pick.fillTx, t: 0 },
      { key: "react", chain: "lasna", title: "Reactive decides who is paid", detail: "react() sees the fill and requests a payout callback, from escrow flowing the other way.", tx: pick.hubTx, t: Math.max(0, pick.fillToHub) },
      { key: "paid", chain: "unichain", title: "The solver is repaid on Unichain", detail: `Paid, ${pick.fillToRepay} s after the fill, on the chain it spent on.`, tx: pick.paidTx[0], t: pick.fillToRepay },
      { key: "check", chain: "lasna", title: "Both chains are checked again", detail: "A Cron tick asks each spoke whether the deposit and the fill still exist.", tx: "https://lasna.reactscan.net/tx/0x374713d25a4ecd6bd31ee60bb883361415ccee2f567425a5c376a1eaf9e88d47", t: null },
      { key: "final", chain: "lasna", title: "Final", detail: "Both answers came back yes, so the order is final.", tx: "https://lasna.reactscan.net/tx/0x80811e7059bd6fed836f714a0deff2fd70de527e2fcc3d8c0102e833fa71ada2", t: null },
    ],
  });
}
console.log(`web/data written (${orders.length} orders in flow.json${latestLatency ? `, latency from ${latestLatency}` : ", no live latency yet"})`);
