const { expect } = require("chai");
const { runScenario, checkInvariants } = require("./helpers/scenario");

// Random runs with reorged fills and phantom deposits mixed in. After everything settles:
// users lost nothing, every chain's ledger equals its real token balance, nothing was left unplaced,
// and no order repaid its solver more than once.
describe("Invariants under random traffic with reorgs", function () {
  this.timeout(600000);
  for (const seed of [1, 7, 42, 1337, 2026]) {
    it(`seed ${seed}: users lose nothing and every ledger matches its spoke`, async () => {
      const run = await runScenario({ seed, steps: 45 });
      const { violations, summary } = await checkInvariants(run);
      expect(violations, JSON.stringify(summary)).to.deep.equal([]);
      expect(summary.orders).to.be.greaterThan(5);
    });
  }

  it("a heavy-reorg run (40% of fills, 25% of deposits vanish) still loses users nothing", async () => {
    const run = await runScenario({ seed: 99, steps: 50, reorgRate: 0.4, phantomRate: 0.25 });
    const { violations, summary } = await checkInvariants(run);
    expect(violations, JSON.stringify(summary)).to.deep.equal([]);
    expect(run.reorgs + run.phantoms).to.be.greaterThan(2);
  });
});
