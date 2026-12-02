const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("./helpers/fixture");
const { LEGACY_SYSTEM, CRON10_TOPIC_0, LASNA } = require("./helpers/reactive");

const OPENED = ethers.id("Opened(bytes32,address,uint256,address,uint256,uint256,uint256,uint64,uint8)");
const FILLED = ethers.id("Filled(bytes32,address,uint256)");
const PAID = ethers.id("Paid(bytes32,address,uint256)");
const CHECKED = ethers.id("Checked(uint8,bytes32[],bool[])");
const CRON100 = "0xb49937fb8970e19fd46d48f7e3fb00d659deac0347f79cd7cb542f0fc1503c70";
const FUNDED = ethers.id("Funded(address,uint256)");
const S = { None: 0n, Open: 1n, Filled: 2n, Final: 3n, Refunded: 4n, Failed: 5n };

describe("FloatHub", function () {
  let f;
  beforeEach(async () => {
    f = await deployFloat();
  });

  describe("setup and access", () => {
    it("subscribes to all five spoke events on both chains", async () => {
      for (const [chain, spoke] of [[BASE, f.spokeA], [UNI, f.spokeB]]) {
        for (const t of [OPENED, FILLED, PAID, CHECKED, FUNDED]) {
          expect(await f.sys.isSubscribed(await f.hub.getAddress(), chain, await spoke.getAddress(), t)).to.equal(true);
        }
      }
      expect(await f.hub.chainCount()).to.equal(2);
    });

    it("only the owner can add spokes, change timers, toggle cron or withdraw", async () => {
      const h = f.hub.connect(f.stranger);
      await expect(h.addSpoke(1, f.stranger.address, 1)).to.be.revertedWithCustomError(f.hub, "NotOwner");
      await expect(h.setTimers(1, 1)).to.be.revertedWithCustomError(f.hub, "NotOwner");
      await expect(h.setCheckDelay(BASE, 1)).to.be.revertedWithCustomError(f.hub, "NotOwner");
      await expect(h.setCron(CRON100)).to.be.revertedWithCustomError(f.hub, "NotOwner");
      await expect(h.withdraw(f.stranger.address, 0)).to.be.revertedWithCustomError(f.hub, "NotOwner");
    });

    it("re-adding a spoke updates it without duplicating the chain", async () => {
      await f.hub.addSpoke(BASE, await f.spokeA.getAddress(), 5);
      expect(await f.hub.chainCount()).to.equal(2);
      expect(await f.hub.checkDelay(BASE)).to.equal(5);
    });

    it("react() can only be called by the system contract", async () => {
      const rec = { chainId: 1, contractAddress: ethers.ZeroAddress, topic0: 0, topic1: 0, topic2: 0, topic3: 0, data: "0x", blockNumber: 0, opCode: 0, blockHash: 0, txHash: 0, logIndex: 0 };
      await expect(f.hub.connect(f.stranger).react(rec)).to.be.revertedWithCustomError(f.hub, "NotAuthorized");
    });

    it("setCron picks the tick interval: switching unsubscribes the old one, 0 switches off", async () => {
      const hub = await f.hub.getAddress();
      const here = (await ethers.provider.getNetwork()).chainId; // the hub subscribes on its own chain (Lasna in production)
      expect(await f.sys.isSubscribed(hub, here, LEGACY_SYSTEM, CRON10_TOPIC_0)).to.equal(true); // fixture default
      await f.hub.setCron(CRON100);
      expect(await f.sys.isSubscribed(hub, here, LEGACY_SYSTEM, CRON10_TOPIC_0)).to.equal(false);
      expect(await f.sys.isSubscribed(hub, here, LEGACY_SYSTEM, CRON100)).to.equal(true);
      expect(await f.hub.cronTopic()).to.equal(BigInt(CRON100));
      await f.hub.setCron(CRON100); // no-op
      await f.hub.setCron(0);
      expect(await f.sys.isSubscribed(hub, here, LEGACY_SYSTEM, CRON100)).to.equal(false);
      expect(await f.hub.cronTopic()).to.equal(0);
    });

    it("rejects a topic that is not a Reactive cron topic", async () => {
      await expect(f.hub.setCron(ethers.id("nope"))).to.be.revertedWithCustomError(f.hub, "BadCronTopic");
    });

    it("ignores ticks of an interval it did not choose, and all ticks when off", async () => {
      const o = await f.open({ ttl: 60 });
      await f.relay.settle(o.receipt);
      await time.increase(200);
      await f.hub.setCron(CRON100);
      await f.relay.tick(); // a Cron10 tick: ignored now
      expect((await f.hub.orders(o.id)).status).to.equal(S.Open);
      await f.hub.setCron(0);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Open);
      await f.hub.setCron(CRON10_TOPIC_0);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Refunded);
    });

    it("owner can withdraw REACT and anyone can trigger coverDebt", async () => {
      await f.owner.sendTransaction({ to: await f.hub.getAddress(), value: 1000n });
      await f.hub.withdraw(f.owner.address, 1000n);
      await f.hub.connect(f.stranger).coverDebt();
    });
  });

  describe("ignores what it should not trust", () => {
    it("drops logs from an unregistered contract even with a valid topic", async () => {
      const { receipt } = await f.open();
      const log = receipt.logs.find((l) => l.topics[0] === OPENED);
      await f.relay.deliverRecord({ ...f.relay.toRecord(log, BASE), contractAddress: f.stranger.address });
      const id = log.topics[1];
      expect((await f.hub.orders(id)).status).to.equal(S.None);
    });

    it("drops a spoke's log replayed as if from another chain", async () => {
      const { receipt, id } = await f.open();
      const log = receipt.logs.find((l) => l.topics[0] === OPENED);
      await f.relay.deliver(log, UNI); // spokeA is not the UNI spoke
      expect((await f.hub.orders(id)).status).to.equal(S.None);
    });

    it("ignores a duplicate delivery of the same deposit", async () => {
      const { receipt, id } = await f.open({ amountIn: 100 });
      await f.relay.settle(receipt);
      await f.relay.settle(receipt);
      expect(await f.hub.available(BASE)).to.equal(USD(100));
      expect((await f.hub.orders(id)).status).to.equal(S.Open);
    });

    it("ignores a Cron-topic log that does not come from the system cron contract", async () => {
      await f.relay.deliverRecord({ chainId: LASNA, contractAddress: f.stranger.address, topic0: BigInt(CRON10_TOPIC_0), topic1: 0, topic2: 0, topic3: 0, data: "0x", blockNumber: 0, opCode: 1, blockHash: 0, txHash: 0, logIndex: 0 });
    });

    it("ignores a fill whose log comes from the origin chain instead of the destination", async () => {
      const { id, receipt } = await f.open();
      await f.relay.settle(receipt);
      const fake = { chainId: BASE, contractAddress: await f.spokeA.getAddress(), topic0: BigInt(FILLED), topic1: BigInt(id), topic2: BigInt(f.solver.address), topic3: 0, data: ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BASE]), blockNumber: 1, opCode: 3, blockHash: 0, txHash: 0, logIndex: 0 };
      await f.relay.deliverRecord(fake);
      expect((await f.hub.orders(id)).status).to.equal(S.Open);
    });
  });

  describe("the loop: deposit -> fill -> repayment in the same Reactive pass", () => {
    it("records the deposit as available escrow on the origin chain", async () => {
      const { receipt, id } = await f.open({ amountIn: 100 });
      await f.relay.settle(receipt);
      const o = await f.hub.orders(id);
      expect(o.status).to.equal(S.Open);
      expect(o.originChainId).to.equal(BASE);
      expect(o.destChainId).to.equal(UNI);
      expect(o.user).to.equal(f.user.address);
      expect(await f.hub.available(BASE)).to.equal(USD(100));
    });

    it("repays an INSTANT order's solver as soon as the fill is seen", async () => {
      const { receipt, id, params } = await f.open({ amountIn: 100, amountOut: 99 });
      await f.relay.settle(receipt);
      const before = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(params, { repay: BASE }));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(before + USD(100)); // earned 1 fUSD spread
      const o = await f.hub.orders(id);
      expect(o.status).to.equal(S.Filled);
      expect(o.solverPaid).to.equal(true);
      expect(await f.hub.available(BASE)).to.equal(0);
    });

    it("confirms the payout when the spoke's Paid event comes back", async () => {
      const { receipt, params } = await f.open();
      await f.relay.settle(receipt);
      const r = await f.fill(params, { repay: BASE });
      await f.relay.settle(r);
      const payoutId = await f.hub.payoutList(0);
      expect((await f.hub.payouts(payoutId)).done).to.equal(true);
    });

    it("handles a fill whose log arrives before the deposit's log", async () => {
      const { receipt, params, id } = await f.open();
      const fr = await f.fill(params, { repay: BASE });
      await f.relay.settle(fr); // fill first
      expect((await f.hub.pendingFills(id)).solver).to.equal(f.solver.address);
      const before = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(receipt); // then the deposit
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(before + USD(100));
      expect((await f.hub.pendingFills(id)).solver).to.equal(ethers.ZeroAddress);
    });

    it("an unknown repay chain falls back to the destination chain", async () => {
      const { receipt, params, id } = await f.open();
      await f.relay.settle(receipt);
      await f.relay.settle(await f.fill(params, { repay: 999n }));
      expect((await f.hub.orders(id)).repayChainId).to.equal(UNI);
    });
  });

  describe("netting: repaid on the chain you choose, from other users' escrow", () => {
    it("pays a solver on the chain it spent on, from an opposite order's escrow; it never touches Base", async () => {
      const opp = await f.open({ origin: UNI, amountIn: 100, amountOut: 99 });
      await f.relay.settle(opp.receipt);
      const o = await f.open({ origin: BASE, amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      const b0 = await f.tokenB.balanceOf(f.solver.address);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: UNI }));
      expect(await f.tokenB.balanceOf(f.solver.address)).to.equal(b0 - USD(99) + USD(100));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0);
      expect(await f.hub.repaidOnChosenChain()).to.equal(USD(100));
      expect(await f.hub.repaidElsewhere()).to.equal(0);
      // The Base escrow (100) is now available for whoever fills the Unichain->Base order.
      expect(await f.hub.available(BASE)).to.equal(USD(100));
      expect(await f.hub.available(UNI)).to.equal(0);
    });

    it("the opposite order's solver is then repaid on Base from the first user's escrow", async () => {
      const opp = await f.open({ origin: UNI, amountIn: 100, amountOut: 99 });
      await f.relay.settle(opp.receipt);
      const o = await f.open({ origin: BASE, amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: UNI }));
      const a0 = await f.tokenA.balanceOf(f.solver2.address);
      await f.relay.settle(await f.fill(opp.params, { by: f.solver2, repay: BASE }));
      expect(await f.tokenA.balanceOf(f.solver2.address)).to.equal(a0 - USD(99) + USD(100));
      expect(await f.hub.repaidOnChosenChain()).to.equal(USD(200));
      expect(await f.hub.available(BASE)).to.equal(0);
      expect(await f.hub.available(UNI)).to.equal(0);
    });

    it("falls back to the origin chain when the chosen chain has no escrow", async () => {
      const o = await f.open({ origin: BASE, amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: UNI }));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(100));
      expect(await f.hub.repaidElsewhere()).to.equal(USD(100));
    });

    it("splits a repayment across chains when the chosen chain has only part of it", async () => {
      const opp = await f.open({ origin: UNI, amountIn: 30, amountOut: 29 });
      await f.relay.settle(opp.receipt);
      const o = await f.open({ origin: BASE, amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      const b0 = await f.tokenB.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: UNI }));
      expect(await f.tokenB.balanceOf(f.solver.address)).to.equal(b0 - USD(99) + USD(30));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(70));
      expect(await f.hub.repaidOnChosenChain()).to.equal(USD(30));
      expect(await f.hub.repaidElsewhere()).to.equal(USD(70));
    });

    it("funded reserve counts as available liquidity and as reserve", async () => {
      await f.fundSpoke(UNI, 500);
      expect(await f.hub.available(UNI)).to.equal(USD(500));
      expect(await f.hub.reserve()).to.equal(USD(500));
    });
  });

  describe("SAFE mode: repay only after the finality check", () => {
    it("does not repay on fill", async () => {
      const o = await f.open({ mode: 1 });
      await f.relay.settle(o.receipt);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0);
      expect((await f.hub.orders(o.id)).solverPaid).to.equal(false);
    });

    it("sends no checks before the delay, then checks both chains and repays once both pass", async () => {
      const o = await f.open({ mode: 1 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      expect((await f.relay.tick()).length).to.equal(0);
      await time.increase(31);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      const reqs = await f.relay.tick();
      expect(reqs.length).to.equal(2); // one check per chain
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(100));
      expect((await f.hub.orders(o.id)).status).to.equal(S.Final);
    });
  });

  describe("finality checks for INSTANT orders", () => {
    it("marks an honest order Final after the check, with no second repayment", async () => {
      const o = await f.open();
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await time.increase(31);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Final);
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0);
    });

    it("batches many due checks into one callback per chain", async () => {
      for (let i = 0; i < 5; i++) {
        const o = await f.open();
        await f.relay.settle(o.receipt);
        await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      }
      await time.increase(31);
      const reqs = await f.relay.tick();
      expect(reqs.length).to.equal(2);
      expect((await f.hub.queueSizes()).checksPending).to.equal(0);
    });

    it("ignores a duplicate check answer", async () => {
      const o = await f.open({ mode: 1 });
      await f.relay.settle(o.receipt);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      await time.increase(31);
      await f.relay.tick();
      // Replay the same check by hand: order is Final now, nothing changes.
      const payload = f.spokeA.interface.encodeFunctionData("check", [ethers.ZeroAddress, [o.id], []]);
      const r = await (await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), payload)).wait();
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.settle(r);
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0);
    });
  });

  describe("refunds: unfilled orders return automatically", () => {
    it("does not refund before deadline + grace", async () => {
      const o = await f.open({ ttl: 60 });
      await f.relay.settle(o.receipt);
      await time.increase(60 + 100);
      await f.relay.tick();
      expect((await f.hub.orders(o.id)).status).to.equal(S.Open);
    });

    it("refunds the user on the origin chain after deadline + grace", async () => {
      const o = await f.open({ ttl: 60, amountIn: 100 });
      await f.relay.settle(o.receipt);
      const a0 = await f.tokenA.balanceOf(f.user.address);
      await time.increase(60 + 121);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(a0 + USD(100));
      expect((await f.hub.orders(o.id)).status).to.equal(S.Refunded);
    });

    it("a fill delivered after the refund (Reactive slower than the grace) still repays the solver, from the reserve", async () => {
      await f.fundSpoke(BASE, 500);
      const o = await f.open({ ttl: 60, amountIn: 100 });
      await f.relay.settle(o.receipt);
      const fr = await f.fill(o.params, { repay: BASE }); // filled in time on the destination...
      await time.increase(60 + 121);
      await f.relay.tick(); // ...but its log reaches the hub only after the refund
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await expect(f.relay.settle(fr)).to.not.be.reverted;
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(100));
      expect(await f.hub.reserve()).to.equal(USD(400));
    });

    it("scans a long list a slice per tick and gets to every order", async () => {
      const ids = [];
      for (let i = 0; i < 20; i++) {
        const o = await f.open({ ttl: 60, amountIn: 1, amountOut: 1 });
        await f.relay.settle(o.receipt);
        ids.push(o.id);
      }
      await time.increase(200);
      let ticks = 0;
      const allRefunded = async () => {
        for (const id of ids) if ((await f.hub.orders(id)).status !== S.Refunded) return false;
        return true;
      };
      while (!(await allRefunded()) && ticks < 6) {
        await f.relay.tick();
        ticks++;
      }
      expect(await allRefunded()).to.equal(true);
      expect(ticks).to.be.at.most(3); // 20 orders: a slice of 16 per tick, decisions under the gas budget
    });
  });

  describe("payout delivery: retried until the spoke confirms", () => {
    it("re-sends a payout the spoke could not pay, and it lands once funds arrive", async () => {
      // Make the hub believe Base has escrow the spoke does not hold: the deposit log is real,
      // but we drain the spoke first so the payout comes back short.
      const o = await f.open({ amountIn: 100 });
      await f.relay.settle(o.receipt);
      // Pay the solver on Base while the spoke is empty: simulate by moving the spoke's tokens out with a hub payout to the user.
      const drain = f.spokeA.interface.encodeFunctionData("payout", [ethers.ZeroAddress, ethers.id("drain"), f.stranger.address, USD(100)]);
      await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), drain);
      const fr = await f.fill(o.params, { repay: BASE });
      await f.relay.settle(fr);
      const pid = await f.hub.payoutList(0);
      expect((await f.hub.payouts(pid)).done).to.equal(false);
      // Liquidity arrives, time passes, the next tick re-sends and the payout lands.
      await f.spokeA.connect(f.funder).fund(USD(100)); // not relayed on purpose: raw tokens only
      await time.increase(121);
      const a0 = await f.tokenA.balanceOf(f.solver.address);
      await f.relay.tick();
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(a0 + USD(100));
      expect((await f.hub.payouts(pid)).done).to.equal(true);
    });

    it("does not re-send a payout that is still within resendAfter", async () => {
      const o = await f.open();
      await f.relay.settle(o.receipt);
      const drain = f.spokeA.interface.encodeFunctionData("payout", [ethers.ZeroAddress, ethers.id("drain"), f.stranger.address, USD(100)]);
      await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), drain);
      await f.relay.settle(await f.fill(o.params, { repay: BASE }));
      const n = f.relay.callbacks.length;
      await f.relay.tick();
      expect(f.relay.callbacks.length).to.equal(n);
    });
  });
});
