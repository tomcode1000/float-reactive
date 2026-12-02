// Reorgs are simulated for real: the fill (or deposit) is mined, its log captured, then the chain is
// rolled back with evm_revert. The hub hears about something the chain no longer contains, exactly as
// it would after a reorg on Base or Unichain, and the finality check must catch it.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("./helpers/fixture");

const S = { None: 0n, Open: 1n, Filled: 2n, Final: 3n, Refunded: 4n, Failed: 5n };

describe("Finality: confirm or claw back", function () {
  let f;
  beforeEach(async () => {
    f = await deployFloat({ checkDelay: 30 });
    await f.fundSpoke(BASE, 500); // the reserve that makes users whole
    await f.fundSpoke(UNI, 500);
  });

  async function hubEvents(name) {
    return f.hub.queryFilter(f.hub.filters[name]());
  }

  describe("the fill vanishes after an INSTANT repayment", () => {
    let o, userBefore, solverBefore;
    beforeEach(async () => {
      o = await f.open({ amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      userBefore = await f.tokenA.balanceOf(f.user.address);
      solverBefore = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.drain(await f.fillThenReorg(o.params, { repay: BASE }));
    });

    it("the solver was repaid in seconds, before anyone knew", async () => {
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(solverBefore + USD(100));
      expect(await f.spokeB.filledBy(o.id)).to.equal(ethers.ZeroAddress); // the chain no longer has the fill
    });

    it("the check catches it and the user is paid back first", async () => {
      await time.increase(31);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(userBefore + USD(100));
      expect((await f.hub.orders(o.id)).status).to.equal(S.Refunded);
    });

    it("the solver now owes the amount, and the reserve carries it meanwhile", async () => {
      await time.increase(31);
      await f.relay.tick();
      expect(await f.hub.debt(f.solver.address)).to.equal(USD(100));
      expect(await f.hub.reserve()).to.equal(USD(1000) - USD(100));
      const ev = await hubEvents("ReorgCaught");
      expect(ev[0].args.fillMissing).to.equal(true);
      expect(ev[0].args.escrowMissing).to.equal(false);
      expect(ev[0].args.debtAdded).to.equal(USD(100));
    });

    it("a solver in debt is no longer repaid instantly", async () => {
      await time.increase(31);
      await f.relay.tick();
      const n = await f.open({ amountIn: 100, amountOut: 99 });
      await f.relay.settle(n.receipt);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(n.params, { repay: BASE }));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0); // waits for the check
      const filled = await hubEvents("OrderFilled");
      expect(filled[filled.length - 1].args.instant).to.equal(false);
    });

    it("the debt is cleared from the solver's next repayment and the reserve is refilled", async () => {
      await time.increase(31);
      await f.relay.tick();
      const n = await f.open({ amountIn: 150, amountOut: 149 });
      await f.relay.settle(n.receipt);
      await f.relay.settle(await f.fill(n.params, { repay: BASE }));
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await time.increase(31);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(50)); // 150 owed - 100 debt
      expect(await f.hub.debt(f.solver.address)).to.equal(0);
      expect(await f.hub.reserve()).to.equal(USD(1000));
      expect((await hubEvents("DebtRecovered"))[0].args.amount).to.equal(USD(100));
    });
  });

  describe("the fill vanishes in SAFE mode", () => {
    it("the solver is never paid, the user is refunded, nobody owes anything", async () => {
      const o = await f.open({ amountIn: 100, amountOut: 99, mode: 1 });
      await f.relay.settle(o.receipt);
      const u0 = await f.tokenA.balanceOf(f.user.address);
      const s0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.drain(await f.fillThenReorg(o.params, { repay: BASE }));
      await time.increase(31);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(s0);
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(u0 + USD(100));
      expect(await f.hub.debt(f.solver.address)).to.equal(0);
      expect(await f.hub.reserve()).to.equal(USD(1000));
    });
  });

  describe("the deposit vanishes (phantom escrow)", () => {
    it("INSTANT: the solver was repaid from the pool, so it owes it back and the ledger is corrected", async () => {
      const o = await f.openThenReorg({ amountIn: 100, amountOut: 99 });
      await f.relay.drain(o.items); // hub counts a deposit Base no longer has
      expect(await f.hub.available(BASE)).to.equal(USD(600));
      const s0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(s0 + USD(100));
      await time.increase(31);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Failed);
      expect(await f.hub.debt(f.solver.address)).to.equal(USD(100));
      expect(await f.hub.available(BASE)).to.equal(USD(400)); // 600 - 100 paid - 100 phantom correction
      expect(await f.tokenA.balanceOf(await f.spokeA.getAddress())).to.equal(USD(400)); // ledger matches the real balance
    });

    it("SAFE: the solver is not paid and owes nothing; delivering against a vanished deposit is its stated origin risk", async () => {
      const o = await f.openThenReorg({ amountIn: 100, amountOut: 99, mode: 1 });
      await f.relay.drain(o.items);
      const s0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      await time.increase(31);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(s0);
      expect(await f.hub.debt(f.solver.address)).to.equal(0);
      expect((await f.hub.orders(o.id)).status).to.equal(S.Failed);
      expect(await f.hub.available(BASE)).to.equal(USD(500));
    });

    it("both vanish: treated as a phantom deposit, and the reserve is untouched in SAFE mode", async () => {
      const o = await f.openThenReorg({ amountIn: 100, amountOut: 99, mode: 1 });
      await f.relay.drain(o.items);
      await f.relay.drain(await f.fillThenReorg(o.params, { repay: BASE }));
      await time.increase(31);
      await f.relay.tick();
      const ev = await hubEvents("ReorgCaught");
      expect(ev[0].args.escrowMissing).to.equal(true);
      expect(ev[0].args.fillMissing).to.equal(true);
      expect(await f.hub.reserve()).to.equal(USD(1000));
    });
  });

  describe("refunds are checked too (regression: found by the invariant fuzz test)", () => {
    it("an expired order whose deposit vanished is NOT refunded; the ledger is corrected instead", async () => {
      const o = await f.openThenReorg({ amountIn: 100, amountOut: 99, ttl: 60 });
      await f.relay.drain(o.items);
      const u0 = await f.tokenA.balanceOf(f.user.address);
      await time.increase(60 + 121);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(u0); // no free money
      expect((await f.hub.orders(o.id)).status).to.equal(S.Failed);
      expect(await f.hub.available(BASE)).to.equal(USD(500));
      expect(await f.hub.reserve()).to.equal(USD(1000));
    });

    it("an expired order with a real deposit is refunded after its escrow check", async () => {
      const o = await f.open({ amountIn: 100, amountOut: 99, ttl: 60 });
      await f.relay.settle(o.receipt);
      const u0 = await f.tokenA.balanceOf(f.user.address);
      await time.increase(60 + 121);
      const reqs = await f.relay.tick();
      expect(reqs.length).to.equal(1); // one escrow check, to Base only
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(u0 + USD(100));
      expect((await f.hub.orders(o.id)).status).to.equal(S.Refunded);
    });

    it("the refund check waits until the deposit is past its chain's safe delay", async () => {
      await f.hub.setCheckDelay(BASE, 1000);
      const o = await f.open({ amountIn: 100, amountOut: 99, ttl: 60 });
      await f.relay.settle(o.receipt);
      await time.increase(60 + 121);
      expect((await f.relay.tick()).length).to.equal(0);
      expect((await f.hub.orders(o.id)).status).to.equal(S.Open);
      await time.increase(1000);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Refunded);
    });
  });

  describe("when the reserve runs out (the stated limit)", () => {
    it("a make-whole the pool cannot cover is queued, never dropped, and paid when liquidity returns", async () => {
      const g = await deployFloat({ checkDelay: 30 }); // no reserve at all
      const o = await g.open({ amountIn: 100, amountOut: 99 });
      await g.relay.settle(o.receipt);
      await g.relay.drain(await g.fillThenReorg(o.params, { repay: BASE })); // solver repaid from the only 100
      const u0 = await g.tokenA.balanceOf(g.user.address);
      await time.increase(31);
      await g.relay.tick();
      expect(await g.hub.shortfall()).to.equal(USD(100));
      expect(await g.tokenA.balanceOf(g.user.address)).to.equal(u0); // nothing to pay with yet
      expect((await g.hub.queryFilter(g.hub.filters.Shortfall()))[0].args.to).to.equal(g.user.address);
      // Liquidity comes back (here: a top-up; in practice also the solver's debt repayment).
      await g.fundSpoke(UNI, 60);
      await g.relay.tick();
      expect(await g.hub.shortfall()).to.equal(USD(40)); // partly paid, on Unichain
      expect(await g.tokenB.balanceOf(g.user.address)).to.equal(USD(10000) + USD(60));
      await g.fundSpoke(BASE, 100);
      await g.relay.tick();
      expect(await g.hub.shortfall()).to.equal(0);
      expect(await g.tokenA.balanceOf(g.user.address)).to.equal(u0 + USD(40));
    });
  });

  describe("check plumbing", () => {
    it("a check answer from the wrong chain is ignored", async () => {
      const o = await f.open({ mode: 1 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      // Ask the *Unichain* spoke about the escrow (which lives on Base): it says "missing", but from the wrong chain.
      const p = f.spokeB.interface.encodeFunctionData("check", [ethers.ZeroAddress, [o.id], []]);
      const r = await (await f.proxy.deliver(await f.hub.getAddress(), await f.spokeB.getAddress(), p)).wait();
      await f.relay.settle(r);
      expect((await f.hub.orders(o.id)).checks).to.equal(0);
    });

    it("an order is resolved only once both answers are in", async () => {
      const o = await f.open({ mode: 1 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      const p = f.spokeA.interface.encodeFunctionData("check", [ethers.ZeroAddress, [o.id], []]);
      const r = await (await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), p)).wait();
      await f.relay.settle(r);
      expect((await f.hub.orders(o.id)).status).to.equal(S.Filled);
    });
  });
});
