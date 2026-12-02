const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI } = require("./helpers/fixture");
const { runScenario } = require("./helpers/scenario");

// Reactive Network caps a reactive transaction at 900,000 gas (docs: Economy > Gas limits).
// A react() over the cap would never run on the live network, so every path must stay under it.
const REACTIVE_GAS_CAP = 900_000n;

describe("Gas: every react() fits Reactive's 900,000 cap", function () {
  this.timeout(300000);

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

  it("no react() in a random run with reorgs comes near the cap", async () => {
    const run = await runScenario({ seed: 5, steps: 50 });
    const max = run.f.relay.maxReactGas;
    expect(max < REACTIVE_GAS_CAP, `max react gas ${max}`).to.equal(true);
    console.log(`      max react() gas: ${max} over ${run.f.relay.reactCount} reactive transactions`);
  });
});
