const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("./helpers/fixture");

const orderIdOf = (p) =>
  ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["tuple(uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8)"],
      [[p.originChainId, p.originSpoke, p.nonce, p.user, p.recipient, p.destChainId, p.amountIn, p.amountOut, p.fillDeadline, p.mode]]
    )
  );

describe("FloatSpoke", function () {
  let f;
  beforeEach(async () => {
    f = await deployFloat();
  });

  describe("open (user deposits)", () => {
    it("escrows amountIn and emits Opened with an id anyone can recompute", async () => {
      const before = await f.tokenA.balanceOf(f.user.address);
      const { id, params } = await f.open({ amountIn: 100, amountOut: 99 });
      expect(await f.tokenA.balanceOf(f.user.address)).to.equal(before - USD(100));
      expect(await f.tokenA.balanceOf(await f.spokeA.getAddress())).to.equal(USD(100));
      expect(await f.spokeA.escrowed(id)).to.equal(USD(100));
      expect(orderIdOf(params)).to.equal(id);
    });

    it("increments the nonce so identical orders get different ids", async () => {
      const a = await f.open();
      const b = await f.open();
      expect(a.id).to.not.equal(b.id);
      expect(b.params.nonce).to.equal(a.params.nonce + 1n);
    });

    it("rejects an order to its own chain", async () => {
      const now = await time.latest();
      await expect(f.spokeA.connect(f.user).open(BASE, f.recipient.address, USD(1), USD(1), now + 60, 0)).to.be.revertedWithCustomError(f.spokeA, "SameChain");
    });

    it("rejects zero amounts", async () => {
      const now = await time.latest();
      await expect(f.spokeA.connect(f.user).open(UNI, f.recipient.address, 0, 0, now + 60, 0)).to.be.revertedWithCustomError(f.spokeA, "BadAmounts");
      await expect(f.spokeA.connect(f.user).open(UNI, f.recipient.address, USD(1), 0, now + 60, 0)).to.be.revertedWithCustomError(f.spokeA, "BadAmounts");
    });

    it("rejects amountOut above amountIn (the solver can't be asked to lose money by construction)", async () => {
      const now = await time.latest();
      await expect(f.spokeA.connect(f.user).open(UNI, f.recipient.address, USD(1), USD(2), now + 60, 0)).to.be.revertedWithCustomError(f.spokeA, "BadAmounts");
    });

    it("rejects a deadline in the past", async () => {
      const now = await time.latest();
      await expect(f.spokeA.connect(f.user).open(UNI, f.recipient.address, USD(1), USD(1), now - 1, 0)).to.be.revertedWithCustomError(f.spokeA, "DeadlinePassed");
    });

    it("clamps unknown modes to SAFE", async () => {
      const { params } = await f.open({ mode: 7 });
      expect(await f.spokeA.escrowed(orderIdOf({ ...params, mode: 1 }))).to.equal(USD(100));
    });
  });

  describe("fill (solver delivers)", () => {
    it("moves amountOut from the solver to the recipient and records the solver", async () => {
      const { id, params } = await f.open({ amountIn: 100, amountOut: 99 });
      const r0 = await f.tokenB.balanceOf(f.recipient.address);
      await f.fill(params);
      expect(await f.tokenB.balanceOf(f.recipient.address)).to.equal(r0 + USD(99));
      expect(await f.spokeB.filledBy(id)).to.equal(f.solver.address);
    });

    it("emits Filled with the chain the solver wants to be repaid on", async () => {
      const { id, params } = await f.open();
      await expect(f.spokeB.connect(f.solver).fill(params, BASE)).to.emit(f.spokeB, "Filled").withArgs(id, f.solver.address, BASE);
    });

    it("refuses a fill on the wrong chain", async () => {
      const { params } = await f.open();
      await expect(f.spokeA.connect(f.solver).fill(params, BASE)).to.be.revertedWithCustomError(f.spokeA, "WrongChain");
    });

    it("refuses a second fill of the same order", async () => {
      const { params } = await f.open();
      await f.fill(params);
      await expect(f.spokeB.connect(f.solver2).fill(params, UNI)).to.be.revertedWithCustomError(f.spokeB, "AlreadyFilled");
    });

    it("accepts a fill exactly at the deadline and refuses one a second later (no refund race)", async () => {
      const a = await f.open({ ttl: 100 });
      await time.setNextBlockTimestamp(a.params.fillDeadline);
      await f.fill(a.params);
      const b = await f.open({ ttl: 100 });
      await time.setNextBlockTimestamp(b.params.fillDeadline + 1n);
      await expect(f.spokeB.connect(f.solver).fill(b.params, UNI)).to.be.revertedWithCustomError(f.spokeB, "DeadlinePassed");
    });

    it("a tampered order (different amount) gets a different id and cannot pass as the real one", async () => {
      const { id, params } = await f.open({ amountIn: 100, amountOut: 99 });
      await f.fill({ ...params, amountOut: USD(1) });
      expect(await f.spokeB.filledBy(id)).to.equal(ethers.ZeroAddress);
    });
  });

  describe("callbacks (only the hub, only through the proxy)", () => {
    it("rejects a payout called directly by anyone", async () => {
      await expect(f.spokeA.connect(f.stranger).payout(await f.hub.getAddress(), ethers.ZeroHash, f.stranger.address, 1)).to.be.revertedWithCustomError(f.spokeA, "NotAuthorized");
    });

    it("rejects a payout through the proxy from a reactive contract that is not the hub", async () => {
      await f.fundSpoke(BASE, 100);
      const payload = f.spokeA.interface.encodeFunctionData("payout", [ethers.ZeroAddress, ethers.id("x"), f.stranger.address, USD(50)]);
      await expect(f.proxy.deliver(f.stranger.address, await f.spokeA.getAddress(), payload)).to.emit(f.proxy, "CallbackFailure");
      expect(await f.tokenA.balanceOf(f.stranger.address)).to.equal(USD(10000) - USD(0));
    });

    it("executes a hub payout once, and ignores a re-send of the same payout id", async () => {
      await f.fundSpoke(BASE, 100);
      const payload = f.spokeA.interface.encodeFunctionData("payout", [ethers.ZeroAddress, ethers.id("p1"), f.solver.address, USD(40)]);
      const before = await f.tokenA.balanceOf(f.solver.address);
      await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), payload);
      await f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), payload);
      expect(await f.tokenA.balanceOf(f.solver.address)).to.equal(before + USD(40));
      expect(await f.spokeA.paid(ethers.id("p1"))).to.equal(true);
    });

    it("emits PayoutShort instead of reverting when it lacks the tokens, so it can be retried", async () => {
      const payload = f.spokeA.interface.encodeFunctionData("payout", [ethers.ZeroAddress, ethers.id("p2"), f.solver.address, USD(40)]);
      await expect(f.proxy.deliver(await f.hub.getAddress(), await f.spokeA.getAddress(), payload)).to.emit(f.spokeA, "PayoutShort");
      expect(await f.spokeA.paid(ethers.id("p2"))).to.equal(false);
    });

    it("check() reports what exists on the current chain history, one event per batch", async () => {
      const { id, params } = await f.open();
      await f.fill(params);
      const ghost = ethers.id("never-happened");
      const read = async (spoke, escrowIds, fillIds) => {
        const p = spoke.interface.encodeFunctionData("check", [ethers.ZeroAddress, escrowIds, fillIds]);
        const r = await (await f.proxy.deliver(await f.hub.getAddress(), await spoke.getAddress(), p)).wait();
        return r.logs.map((l) => { try { return spoke.interface.parseLog(l); } catch { return null; } }).filter((x) => x && x.name === "Checked");
      };
      const a = await read(f.spokeA, [id, ghost], []);
      expect(a.length).to.equal(1);
      expect(a[0].args.kind).to.equal(0);
      expect([...a[0].args.orderIds]).to.deep.equal([id, ghost]);
      expect([...a[0].args.ok]).to.deep.equal([true, false]);
      const b = await read(f.spokeB, [], [id, ghost]);
      expect(b.length).to.equal(1);
      expect(b[0].args.kind).to.equal(1);
      expect([...b[0].args.ok]).to.deep.equal([true, false]);
      expect((await read(f.spokeA, [], [])).length).to.equal(0); // empty batch: no event, nothing to pay for
    });

    it("rejects check() called directly", async () => {
      await expect(f.spokeA.connect(f.stranger).check(await f.hub.getAddress(), [], [])).to.be.revertedWithCustomError(f.spokeA, "NotAuthorized");
    });
  });

  describe("fund and housekeeping", () => {
    it("fund() pulls tokens and emits Funded", async () => {
      await expect(f.spokeA.connect(f.funder).fund(USD(5))).to.emit(f.spokeA, "Funded").withArgs(f.funder.address, USD(5));
    });

    it("stores the proxy as payer and the hub as the only callback sender", async () => {
      expect(await f.spokeA._SERVICE_PROVIDER()).to.equal(await f.proxy.getAddress());
      expect(await f.spokeA._CALLBACK_SENDER()).to.equal(await f.hub.getAddress());
      expect(await f.spokeA.selfChainId()).to.equal(BASE);
    });

    it("coverDebt() is callable and a no-op with no debt", async () => {
      await f.spokeA.coverDebt();
    });
  });

  describe("FloatUSD test token", () => {
    it("has 6 decimals and caps a single mint", async () => {
      expect(await f.tokenA.decimals()).to.equal(6);
      await expect(f.tokenA.mint(f.stranger.address, USD(10001))).to.be.revertedWithCustomError(f.tokenA, "TooMuch");
    });
  });
});
