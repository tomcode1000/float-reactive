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
console.log(`web/data written (${orders.length} orders in flow.json${latestLatency ? `, latency from ${latestLatency}` : ", no live latency yet"})`);
