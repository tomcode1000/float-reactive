// ERC-7683 (Draft, resolver model): FloatResolver turns a Float order into the standard's steps, variables,
// payments and assumptions, and a generic executor with no Float code fills it from that output alone.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("./helpers/fixture");
const X = require("../scripts/lib/erc7683");
const { floatValidators } = require("../scripts/lib/float-assumptions");

const ORDER_T = "tuple(uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8)";
const asTuple = (p) => [p.originChainId, p.originSpoke, p.nonce, p.user, p.recipient, p.destChainId, p.amountIn, p.amountOut, p.fillDeadline, p.mode];
const payloadOf = (p) => ethers.AbiCoder.defaultAbiCoder().encode([ORDER_T], [asTuple(p)]);

describe("ERC-7683: FloatResolver and a generic executor", function () {
  let f, resolver;
  beforeEach(async () => {
    f = await deployFloat({ checkDelay: 30 });
    resolver = await (await ethers.getContractFactory("FloatResolver")).deploy();
    await resolver.setChain(BASE, await f.spokeA.getAddress(), await f.tokenA.getAddress());
    await resolver.setChain(UNI, await f.spokeB.getAddress(), await f.tokenB.getAddress());
  });

  const opts = (extra = {}) => ({
    signerFor: async () => f.solver,
    paymentRecipient: f.solver2.address, // paid somewhere other than the calling account, as the standard allows
    assumptionValidators: floatValidators(async () => ethers.provider),
    ...extra,
  });

  describe("ERC-7930 interoperable addresses", () => {
    it("matches the ERC-7930 example (Ethereum mainnet, 0xd8dA...6045) byte for byte", async () => {
      const spec = "0x00010000010114d8da6bf26964af9d7eed9e03e53415d37aa96045";
      const addr = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
      expect(await resolver.interop(1, addr)).to.equal(spec);
      expect(X.interop(1, addr)).to.equal(spec);
      expect(X.parseInterop(spec)).to.deep.equal({ chainId: 1n, address: addr });
    });

    it("encodes Base Sepolia (84532, 3 bytes) and Unichain Sepolia (1301, 2 bytes) with minimal chain references", async () => {
      const a = await f.spokeA.getAddress();
      expect(await resolver.interop(BASE, a)).to.equal(X.interop(BASE, a));
      expect(X.parseInterop(await resolver.interop(BASE, a)).chainId).to.equal(BASE);
      expect(ethers.dataLength(await resolver.interop(UNI, a))).to.equal(6 + 2 + 20);
    });
  });

  describe("resolve(): the order in the standard's language", () => {
    it("returns one fill step, one PaymentRecipient variable, one payment and four assumptions (INSTANT)", async () => {
      const { params } = await f.open({ amountIn: 100, amountOut: 99 });
      const o = X.decodeOrder(await resolver.resolve(payloadOf(params)));
      expect(o.steps.length).to.equal(1);
      expect(o.variables.map((v) => v.role)).to.deep.equal(["PaymentRecipient"]);
      expect(o.payments.length).to.equal(1);
      expect(o.assumptions.map((a) => a.name)).to.deep.equal(["float.origin-escrow", "float.netting", "reactive.delivery", "float.provisional-repayment"]);
    });

    it("the step calls fill(order, repayChain, repayTo) on the destination spoke, repayTo being variable 0", async () => {
      const { params } = await f.open();
      const [step] = X.decodeOrder(await resolver.resolve(payloadOf(params))).steps;
      expect(step.target).to.deep.equal({ chainId: UNI, address: await f.spokeB.getAddress() });
      expect(step.selector).to.equal(f.spokeB.interface.getFunction("fill((uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8),uint256,address)").selector);
      expect(ethers.dataLength(step.arguments[2])).to.equal(32); // a variable index, not a framed value
      expect(BigInt(step.arguments[2])).to.equal(0n);
      expect(X.unframe(step.arguments[1]).encoding).to.equal(ethers.toBeHex(UNI, 32));
    });

    it("attributes: spends amountOut of the destination token, before the deadline, aborting on AlreadyFilled or DeadlinePassed", async () => {
      const { params } = await f.open({ amountIn: 100, amountOut: 99 });
      const [step] = X.decodeOrder(await resolver.resolve(payloadOf(params))).steps;
      const spend = step.attributes.find((a) => a.name === "SpendsERC20");
      expect(X.parseInterop(spend.args.token).address).to.equal(await f.tokenB.getAddress());
      expect(X.parseInterop(spend.args.spender).address).to.equal(await f.spokeB.getAddress());
      expect(X.parseInterop(spend.args.recipient).address).to.equal(f.recipient.address);
      const timing = step.attributes.find((a) => a.name === "TimingBounds");
      expect(timing.args.field).to.equal("block.timestamp");
      expect(timing.args.lowerBound).to.equal("0x");
      const reasons = step.attributes.filter((a) => a.name === "RevertPolicy").map((a) => [a.args.policy, a.args.expectedReason]);
      expect(reasons).to.deep.equal([
        ["abort", f.spokeB.interface.getError("AlreadyFilled").selector],
        ["abort", f.spokeB.interface.getError("DeadlinePassed").selector],
      ]);
    });

    it("the payment: amountIn of the destination token, from the destination spoke, to variable 0, on step 0, ~3 s for INSTANT", async () => {
      const { params } = await f.open({ amountIn: 100, amountOut: 99 });
      const [pay] = X.decodeOrder(await resolver.resolve(payloadOf(params))).payments;
      expect(pay.kind).to.equal("ERC20");
      expect(pay.token).to.deep.equal({ chainId: UNI, address: await f.tokenB.getAddress() });
      expect(pay.sender).to.deep.equal({ chainId: UNI, address: await f.spokeB.getAddress() });
      expect([pay.recipientVarIdx, pay.onStepIdx, pay.estimatedDelaySeconds]).to.deep.equal([0, 0, 3]);
    });

    it("SAFE orders: the payment's delay is the finality delay and there is no provisional-repayment assumption", async () => {
      const { params } = await f.open({ mode: 1 });
      const o = X.decodeOrder(await resolver.resolve(payloadOf(params)));
      expect(o.payments[0].estimatedDelaySeconds).to.equal(900);
      expect(o.assumptions.map((a) => a.name)).to.not.include("float.provisional-repayment");
    });

    it("rejects orders it cannot vouch for: unknown chains, a wrong origin spoke, bad amounts", async () => {
      const { params } = await f.open();
      await expect(resolver.resolve(payloadOf({ ...params, destChainId: 999n }))).to.be.revertedWithCustomError(resolver, "UnknownChain");
      await expect(resolver.resolve(payloadOf({ ...params, originSpoke: f.stranger.address }))).to.be.revertedWithCustomError(resolver, "UnknownChain");
      await expect(resolver.resolve(payloadOf({ ...params, amountOut: params.amountIn + 1n }))).to.be.revertedWithCustomError(resolver, "BadOrder");
      await expect(resolver.resolve(payloadOf({ ...params, mode: 2 }))).to.be.revertedWithCustomError(resolver, "BadOrder");
    });

    it("payloadOf() matches abi.encode(order), and only the owner configures chains and delays", async () => {
      const { params } = await f.open();
      expect(await resolver.payloadOf(asTuple(params))).to.equal(payloadOf(params));
      await expect(resolver.connect(f.stranger).setChain(1, f.stranger.address, f.stranger.address)).to.be.revertedWithCustomError(resolver, "NotOwner");
      await expect(resolver.connect(f.stranger).setDelays(1, 1)).to.be.revertedWithCustomError(resolver, "NotOwner");
      await resolver.setDelays(5, 600);
      expect(await resolver.instantDelaySeconds()).to.equal(5);
    });
  });

  describe("generic executor: fills from the resolver's output alone", () => {
    it("builds exactly the call data a hand-written fill would", async () => {
      const { params } = await f.open();
      const [step] = X.decodeOrder(await resolver.resolve(payloadOf(params))).steps;
      const args = [step.arguments[0], step.arguments[1], X.frame("address", f.solver2.address)];
      const expected = f.spokeB.interface.encodeFunctionData("fill((uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8),uint256,address)", [asTuple(params), UNI, f.solver2.address]);
      expect(X.buildCalldata(step.selector, args)).to.equal(expected);
    });

    it("fills, and Float pays the PaymentRecipient the resolved amount on the resolved chain", async () => {
      const opp = await f.open({ origin: UNI, amountIn: 100, amountOut: 99 }); // escrow on Unichain for netting
      await f.relay.settle(opp.receipt);
      const o = await f.open({ origin: BASE, amountIn: 100, amountOut: 99 });
      await f.relay.settle(o.receipt);
      const before = await f.tokenB.balanceOf(f.solver2.address);
      const res = await X.resolveAndFill(resolver, payloadOf(o.params), opts());
      expect(res.status).to.equal("filled");
      expect(await f.spokeB.filledBy(o.id)).to.equal(f.solver2.address);
      await f.relay.settle(res.txs[0]); // Reactive delivers the fill; the hub pays
      const [pay] = res.order.payments;
      expect(pay.token.address).to.equal(await f.tokenB.getAddress());
      expect(await f.tokenB.balanceOf(f.solver2.address)).to.equal(before + USD(100));
    });

    it("refuses an order whose assumptions are not whitelisted", async () => {
      const { params, receipt } = await f.open();
      await f.relay.settle(receipt);
      const v = floatValidators(async () => ethers.provider);
      delete v["float.netting"];
      const res = await X.resolveAndFill(resolver, payloadOf(params), opts({ assumptionValidators: v }));
      expect(res.status).to.equal("refused");
      expect(res.reason).to.match(/not whitelisted: float.netting/);
    });

    it("refuses when the origin deposit does not exist (the checked assumption)", async () => {
      const o = await f.openThenReorg({ amountIn: 100, amountOut: 99 });
      const res = await X.resolveAndFill(resolver, payloadOf(o.params), opts());
      expect(res.status).to.equal("refused");
      expect(res.reason).to.match(/assumption failed: float.origin-escrow/);
    });

    it("aborts per RevertPolicy when another solver filled first", async () => {
      const { params } = await f.open();
      await f.fill(params, { by: f.funder });
      const res = await X.resolveAndFill(resolver, payloadOf(params), opts());
      expect(res.status).to.equal("aborted");
      expect(res.reason).to.include(f.spokeB.interface.getError("AlreadyFilled").selector);
    });

    it("aborts per TimingBounds once the deadline has passed", async () => {
      const { params } = await f.open({ ttl: 60 });
      await time.increase(61);
      const res = await X.resolveAndFill(resolver, payloadOf(params), opts());
      expect(res.status).to.equal("aborted");
      expect(res.reason).to.match(/TimingBounds/);
    });
  });

  describe("fill(order, repayChain, repayTo) on the spoke", () => {
    it("repays and records repayTo, not the caller; refuses address(0)", async () => {
      const { params, id } = await f.open();
      const sig = "fill((uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8),uint256,address)";
      await expect(f.spokeB.connect(f.solver)[sig](params, UNI, ethers.ZeroAddress)).to.be.revertedWithCustomError(f.spokeB, "BadPayee");
      await expect(f.spokeB.connect(f.solver)[sig](params, UNI, f.solver2.address)).to.emit(f.spokeB, "Filled").withArgs(id, f.solver2.address, UNI);
      expect(await f.spokeB.filledBy(id)).to.equal(f.solver2.address);
    });
  });
});
