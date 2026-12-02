const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI } = require("./helpers/fixture");
const { runScenario } = require("./helpers/scenario");
const { COVERAGE } = require("./helpers/reactive");

// Reactive Network caps a reactive transaction at 900,000 gas (docs: Economy > Gas limits).
// A react() over the cap would never run on the live network, so every path must stay under it.
const REACTIVE_GAS_CAP = 900_000n;

describe("Gas: every react() fits Reactive's 900,000 cap", function () {
  this.timeout(300000);
  before(function () {
    if (COVERAGE) this.skip(); // instrumented bytecode uses more gas; the cap is checked on normal runs
  });

  it("the busiest Cron tick (16 checks on both chains, 16 refunds scanned) stays under the cap", async () => {
    const f = await deployFloat({ checkDelay: 30 });
    await f.fundSpoke(BASE, 1000);
    await f.fundSpoke(UNI, 1000);
    for (let i = 0; i < 20; i++) {
      const o = await f.open({ origin: i % 2 ? BASE : UNI, amountIn: 5, amountOut: 4, ttl: 60 });
      await f.relay.settle(o.receipt);
      if (i < 16) await f.relay.settle(await f.fill(o.params, { repay: o.params.destChainId }));
    }
    await time.increase(400);
    await f.relay.tick();
    expect(f.relay.maxReactGas < REACTIVE_GAS_CAP, `max react gas ${f.relay.maxReactGas}`).to.equal(true);
  });

  it("a batch of 16 SAFE-mode answers that each repay a solver stays under the cap", async () => {
    const f = await deployFloat({ checkDelay: 30 });
    for (let i = 0; i < 16; i++) {
      const o = await f.open({ origin: BASE, amountIn: 5, amountOut: 4, mode: 1 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
    }
    const s0 = await f.tokenA.balanceOf(f.solver.address);
    await time.increase(31);
    await f.relay.tick();
    expect(f.relay.maxReactGas < REACTIVE_GAS_CAP, `max react gas ${f.relay.maxReactGas}`).to.equal(true);
    console.log(`      worst batch: ${f.relay.maxReactGas} gas`);
    // Decisions that did not fit wait in the queue and are paid on following transactions.
    for (let i = 0; i < 10 && (await f.hub.decisionsPending()) > 0n; i++) await f.relay.tick();
    expect(await f.hub.decisionsPending()).to.equal(0);
    expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(s0 + 16n * 5_000_000n);
  });

  it("no react() in a random run with reorgs comes near the cap", async () => {
    const run = await runScenario({ seed: 5, steps: 50 });
    const max = run.f.relay.maxReactGas;
    expect(max < REACTIVE_GAS_CAP, `max react gas ${max}`).to.equal(true);
    console.log(`      max react() gas: ${max} over ${run.f.relay.reactCount} reactive transactions`);
  });
});
