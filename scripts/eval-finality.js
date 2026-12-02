// Finality eval: many seeded random runs with reorged fills and vanished deposits injected.
// For each run we measure what Float actually did (user loss, ledger drift, debts) and what a
// naive "pay on the first log, never check" design would have lost on the same events.
//
// Usage: npx hardhat run scripts/eval-finality.js   (RUNS=50 STEPS=40 to change size)
const fs = require("fs");
const path = require("path");
const { runScenario, checkInvariants } = require("../test/helpers/scenario");

const RUNS = Number(process.env.RUNS || 50);
const STEPS = Number(process.env.STEPS || 40);
const USD = (x) => Number(x) / 1e6;

async function main() {
  const agg = {
    runs: 0, orders: 0, realFills: 0, reorgedFills: 0, phantomDeposits: 0,
    float: { userLossUsd: 0, runsWithViolations: 0, violations: [] },
    naive: { wrongPayments: 0, userLossUsd: 0, poolLossUsd: 0 },
    reserveUsedUsd: 0, outstandingDebtUsd: 0,
  };
  for (let seed = 1; seed <= RUNS; seed++) {
    const run = await runScenario({ seed, steps: STEPS, reorgRate: 0.15, phantomRate: 0.1 });
    const { violations, summary } = await checkInvariants(run);
    agg.runs++;
    agg.orders += summary.orders;
    agg.realFills += summary.realFills;
    agg.reorgedFills += summary.reorgedFills;
    agg.phantomDeposits += summary.phantomDeposits;
    agg.float.userLossUsd += USD(summary.userLoss);
    if (violations.length) {
      agg.float.runsWithViolations++;
      agg.float.violations.push({ seed, violations });
    }
    agg.reserveUsedUsd += 2 * 2000 - USD(summary.reserve); // both spokes start with 2,000
    agg.outstandingDebtUsd += USD(summary.outstandingSolverDebt);

    // Naive baseline on the same events: pay the solver on the fill log and refund on the deadline,
    // with no finality check.
    for (const o of run.orders) {
      const amt = USD(o.params.amountIn);
      if (o.filled === "reorged" && !o.phantom) {
        // Solver repaid from the user's escrow for a delivery that vanished: the user is out amountIn.
        agg.naive.wrongPayments++;
        agg.naive.userLossUsd += amt;
      }
      if (o.phantom && o.filled === "real") {
        // Solver repaid out of other users' escrow for a deposit that never existed.
        agg.naive.wrongPayments++;
        agg.naive.poolLossUsd += amt;
      }
      if (o.phantom && (o.filled === null || o.filled === "expired")) {
        // Refund of money that was never deposited.
        agg.naive.wrongPayments++;
        agg.naive.poolLossUsd += amt;
      }
    }
    process.stdout.write(`run ${seed}/${RUNS}: ${summary.orders} orders, ${summary.reorgedFills} reorged fills, ${summary.phantomDeposits} phantom deposits, violations ${violations.length}\n`);
  }
  const out = {
    generatedAt: new Date().toISOString(),
    method: "Seeded random traffic on the local Reactive simulator; reorgs simulated with evm_snapshot/evm_revert (the event was mined, its log delivered, then the chain rolled back).",
    params: { runs: RUNS, stepsPerRun: STEPS, fillReorgRate: 0.15, phantomDepositRate: 0.1, reservePerChainUsd: 2000 },
    totals: agg,
  };
  const file = path.join(__dirname, "..", "docs", "runs", "eval-finality.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`\n${agg.runs} runs, ${agg.orders} orders, ${agg.reorgedFills} reorged fills, ${agg.phantomDeposits} vanished deposits`);
  console.log(`Float: users lost $${agg.float.userLossUsd.toFixed(2)}; runs with any invariant violation: ${agg.float.runsWithViolations}`);
  console.log(`Naive (no checks): ${agg.naive.wrongPayments} wrong payments; users lost $${agg.naive.userLossUsd.toFixed(2)}, pool lost $${agg.naive.poolLossUsd.toFixed(2)}`);
  console.log(`Reserve used net: $${agg.reserveUsedUsd.toFixed(2)}; solver debt still outstanding: $${agg.outstandingDebtUsd.toFixed(2)}`);
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
