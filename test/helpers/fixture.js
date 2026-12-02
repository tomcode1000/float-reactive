const { ethers, network } = require("hardhat");
const { installSystem, Relay, CRON10_TOPIC_0 } = require("./reactive");

const BASE = 84532n;
const UNI = 1301n;
const USD = (n) => ethers.parseUnits(String(n), 6);

async function deployFloat({ checkDelay = 30, refundGrace = 120, resendAfter = 120 } = {}) {
  const [owner, user, solver, solver2, recipient, funder, stranger] = await ethers.getSigners();
  const { sys, sysSigner } = await installSystem();
  const proxy = await (await ethers.getContractFactory("MockCallbackProxy")).deploy();
  const Token = await ethers.getContractFactory("FloatUSD");
  const tokenA = await Token.deploy(); // "USDC" on Base
  const tokenB = await Token.deploy(); // "USDC" on Unichain
  const hub = await (await ethers.getContractFactory("FloatHub")).deploy();
  const Spoke = await ethers.getContractFactory("FloatSpoke");
  const spokeA = await Spoke.deploy(await proxy.getAddress(), await hub.getAddress(), await tokenA.getAddress(), BASE);
  const spokeB = await Spoke.deploy(await proxy.getAddress(), await hub.getAddress(), await tokenB.getAddress(), UNI);
  await hub.addSpoke(BASE, await spokeA.getAddress(), checkDelay);
  await hub.addSpoke(UNI, await spokeB.getAddress(), checkDelay);
  await hub.setTimers(refundGrace, resendAfter);
  await hub.setCron(CRON10_TOPIC_0); // tests tick on Cron10 (~10 s); the live run uses Cron100

  for (const s of [user, solver, solver2, funder, stranger]) {
    for (const [t, sp] of [
      [tokenA, spokeA],
      [tokenB, spokeB],
    ]) {
      await t.mint(s.address, USD(10000));
      await t.connect(s).approve(await sp.getAddress(), ethers.MaxUint256);
    }
  }

  const chainOf = new Map([
    [(await spokeA.getAddress()).toLowerCase(), BASE],
    [(await spokeB.getAddress()).toLowerCase(), UNI],
  ]);
  const relay = new Relay({ hub, sys, sysSigner, proxy, chainOf });
  const spokes = { [BASE]: spokeA, [UNI]: spokeB };
  const tokens = { [BASE]: tokenA, [UNI]: tokenB };

  /** User opens an order on `origin`. Returns { id, params, receipt }. */
  async function open({ from = user, origin = BASE, amountIn = 100, amountOut = 99, ttl = 600, mode = 0, to = recipient } = {}) {
    const spoke = spokes[origin];
    const dest = origin === BASE ? UNI : BASE;
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    const deadline = BigInt(now + ttl);
    const tx = await spoke.connect(from).open(dest, to.address, USD(amountIn), USD(amountOut), deadline, mode);
    const receipt = await tx.wait();
    const ev = receipt.logs.map((l) => { try { return spoke.interface.parseLog(l); } catch { return null; } }).find((p) => p && p.name === "Opened");
    const params = {
      originChainId: origin,
      originSpoke: await spoke.getAddress(),
      nonce: ev.args.nonce,
      user: from.address,
      recipient: to.address,
      destChainId: dest,
      amountIn: USD(amountIn),
      amountOut: USD(amountOut),
      fillDeadline: deadline,
      mode,
    };
    return { id: ev.args.orderId, params, receipt };
  }

  /** Solver fills on the destination chain. */
  async function fill(params, { by = solver, repay } = {}) {
    const spoke = spokes[params.destChainId];
    const tx = await spoke.connect(by).fill(params, repay ?? params.destChainId);
    return tx.wait();
  }

  /** Fill, capture the logs, then roll the chain back: the hub will hear about a fill that no longer exists. */
  async function fillThenReorg(params, opts) {
    const snap = await network.provider.send("evm_snapshot", []);
    const r = await fill(params, opts);
    const items = relay.spokeLogs(r);
    await network.provider.send("evm_revert", [snap]);
    return items;
  }

  async function openThenReorg(opts) {
    const snap = await network.provider.send("evm_snapshot", []);
    const o = await open(opts);
    const items = relay.spokeLogs(o.receipt);
    await network.provider.send("evm_revert", [snap]);
    return { ...o, items };
  }

  async function fundSpoke(chain, amount, from = funder) {
    const r = await (await spokes[chain].connect(from).fund(USD(amount))).wait();
    await relay.settle(r);
  }

  return {
    owner, user, solver, solver2, recipient, funder, stranger,
    sys, sysSigner, proxy, hub, spokeA, spokeB, tokenA, tokenB, spokes, tokens, relay,
    open, fill, fillThenReorg, openThenReorg, fundSpoke,
  };
}

module.exports = { deployFloat, BASE, UNI, USD };
