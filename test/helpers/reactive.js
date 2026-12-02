// Local simulator for Reactive Network: delivers origin logs to the hub's react() as the system
// contract would, executes the callbacks the hub requests through a mock callback proxy, and fires
// Cron ticks on demand. Modelled on Reactive-Network/reactive-test-lib, updated for Omni
// (system contract at 0x8888..., requestCallbackV_1_0, CallbackRequest event).
const hre = require("hardhat");
const { ethers, network } = hre;
// Coverage instrumentation inflates gas, so the real cap is only enforced on normal test runs.
const COVERAGE = hre.__SOLIDITY_COVERAGE_RUNNING === true;

const SYSTEM = "0x8888888888888888888888888888888888888888";
const LEGACY_SYSTEM = "0x0000000000000000000000000000000000fffFfF";
const CRON10_TOPIC_0 = "0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687";
const LASNA = 5318007n;
const REACTIVE_GAS_CAP = 900_000;

async function installSystem() {
  const Mock = await ethers.getContractFactory("MockSystemContract");
  const m = await Mock.deploy();
  await m.waitForDeployment();
  await network.provider.send("hardhat_setCode", [SYSTEM, await ethers.provider.getCode(await m.getAddress())]);
  await network.provider.send("hardhat_impersonateAccount", [SYSTEM]);
  await network.provider.send("hardhat_setBalance", [SYSTEM, "0x3635C9ADC5DEA00000"]);
  return { sys: Mock.attach(SYSTEM), sysSigner: await ethers.getSigner(SYSTEM) };
}

class Relay {
  constructor({ hub, sys, sysSigner, proxy, chainOf }) {
    this.hub = hub;
    this.sys = sys;
    this.sysSigner = sysSigner;
    this.proxy = proxy;
    this.chainOf = chainOf; // lowercased spoke address -> logical chain id (bigint)
    this.hubIface = hub.interface;
    this.callbacks = []; // every callback request seen
    this.reactCount = 0;
    this.maxReactGas = 0n; // Reactive caps a reactive transaction at 900,000 gas
    this.reactGas = [];
  }

  /** Spoke logs in a receipt, tagged with their logical chain. */
  spokeLogs(receipt) {
    return receipt.logs
      .filter((l) => this.chainOf.has(l.address.toLowerCase()))
      .map((l) => ({ log: l, chainId: this.chainOf.get(l.address.toLowerCase()) }));
  }

  toRecord(log, chainId) {
    const t = log.topics.map((x) => BigInt(x));
    while (t.length < 4) t.push(0n);
    return {
      chainId,
      contractAddress: log.address,
      topic0: t[0],
      topic1: t[1],
      topic2: t[2],
      topic3: t[3],
      data: log.data,
      blockNumber: BigInt(log.blockNumber),
      opCode: BigInt(log.topics.length),
      blockHash: BigInt(log.blockHash),
      txHash: BigInt(log.transactionHash),
      logIndex: BigInt(log.index),
    };
  }

  /** Deliver one log to react(); returns the callback requests it produced. */
  async deliver(log, chainId) {
    return this.deliverRecord(this.toRecord(log, chainId));
  }

  async deliverRecord(rec) {
    // Reactive caps a reactive transaction at 900,000 gas; enforce it so tests fail where the live network would.
    const tx = await this.hub.connect(this.sysSigner).react(rec, { gasLimit: COVERAGE ? 30_000_000 : REACTIVE_GAS_CAP });
    const r = await tx.wait();
    this.reactCount++;
    this.reactGas.push(r.gasUsed);
    if (r.gasUsed > this.maxReactGas) this.maxReactGas = r.gasUsed;
    const reqs = [];
    for (const l of r.logs) {
      if (l.address.toLowerCase() !== SYSTEM.toLowerCase()) continue;
      let p;
      try {
        p = this.sys.interface.parseLog(l);
      } catch {
        continue;
      }
      if (!p || p.name !== "CallbackRequest") continue;
      const [cfg] = ethers.AbiCoder.defaultAbiCoder().decode(["tuple(uint256,address,uint64,bytes)"], p.args.configuration);
      reqs.push({ chainId: cfg[0], recipient: cfg[1], gasLimit: cfg[2], payload: cfg[3], sender: p.args.sender });
    }
    this.callbacks.push(...reqs);
    return { receipt: r, reqs };
  }

  /** Execute a callback on its destination via the proxy; returns new spoke logs. */
  async execute(req) {
    const tx = await this.proxy.deliver(req.sender, req.recipient, req.payload, { gasLimit: 3_000_000 });
    const r = await tx.wait();
    return this.spokeLogs(r);
  }

  /** Run a receipt's spoke logs through the network until nothing new happens. */
  async settle(receipt, { maxSteps = 200 } = {}) {
    return this.drain(this.spokeLogs(receipt), { maxSteps });
  }

  async drain(items, { maxSteps = 200, hold = false } = {}) {
    const queue = [...items];
    const held = [];
    let steps = 0;
    while (queue.length && steps++ < maxSteps) {
      const { log, chainId } = queue.shift();
      const { reqs } = await this.deliver(log, chainId);
      for (const req of reqs) {
        if (hold) {
          held.push(req);
          continue;
        }
        queue.push(...(await this.execute(req)));
      }
    }
    return held;
  }

  /** One Cron10 tick, fully processed. */
  async tick() {
    const rec = {
      chainId: LASNA,
      contractAddress: LEGACY_SYSTEM,
      topic0: BigInt(CRON10_TOPIC_0),
      topic1: 0n,
      topic2: 0n,
      topic3: 0n,
      data: ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [1]),
      blockNumber: 1n,
      opCode: 1n,
      blockHash: 0n,
      txHash: 0n,
      logIndex: 0n,
    };
    const { reqs } = await this.deliverRecord(rec);
    for (const req of reqs) await this.drain(await this.execute(req));
    return reqs;
  }

  hubEvents(receiptLogs, name) {
    return receiptLogs
      .map((l) => {
        try {
          return this.hubIface.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter((p) => p && p.name === name);
  }
}

module.exports = { COVERAGE, installSystem, Relay, SYSTEM, LEGACY_SYSTEM, CRON10_TOPIC_0, LASNA };
