// Random end-to-end scenario: users open orders both ways, solvers fill (some fills and deposits are
// reorged away), time passes and Cron ticks run. Used by the invariant test and by scripts/eval-finality.js.
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("./fixture");

function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * @returns stats + the final state needed to check invariants.
 */
async function runScenario({ seed = 1, steps = 40, reorgRate = 0.15, phantomRate = 0.1, reserve = 2000 } = {}) {
  const f = await deployFloat({ checkDelay: 30, refundGrace: 120, resendAfter: 60 });
  const rnd = prng(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  await f.fundSpoke(BASE, reserve);
  await f.fundSpoke(UNI, reserve);

  const orders = []; // { id, params, phantom, filled: 'real'|'reorged'|null, solver }
  const solvers = [f.solver, f.solver2];
  const userStart = {
    [BASE]: await f.tokenA.balanceOf(f.user.address),
    [UNI]: await f.tokenB.balanceOf(f.user.address),
  };
  let reorgs = 0;
  let phantoms = 0;

  for (let i = 0; i < steps; i++) {
    const r = rnd();
    if (r < 0.4) {
      const origin = rnd() < 0.5 ? BASE : UNI;
      const amountIn = 1 + Math.floor(rnd() * 200);
      const amountOut = Math.max(1, amountIn - 1);
      const mode = rnd() < 0.7 ? 0 : 1;
      const ttl = 120 + Math.floor(rnd() * 400);
      if (rnd() < phantomRate) {
        const o = await f.openThenReorg({ origin, amountIn, amountOut, mode, ttl });
        await f.relay.drain(o.items);
        orders.push({ ...o, phantom: true, filled: null });
        phantoms++;
      } else {
        const o = await f.open({ origin, amountIn, amountOut, mode, ttl });
        await f.relay.settle(o.receipt);
        orders.push({ ...o, phantom: false, filled: null });
      }
    } else if (r < 0.8) {
      const open = orders.filter((o) => o.filled === null);
      if (!open.length) continue;
      const o = pick(open);
      const now = await time.latest();
      if (BigInt(now) >= o.params.fillDeadline) {
        o.filled = "expired";
        continue;
      }
      const by = pick(solvers);
      const repay = rnd() < 0.8 ? o.params.destChainId : o.params.originChainId;
      if (rnd() < reorgRate) {
        await f.relay.drain(await f.fillThenReorg(o.params, { by, repay }));
        o.filled = "reorged";
        reorgs++;
      } else {
        await f.relay.settle(await f.fill(o.params, { by, repay }));
        o.filled = "real";
      }
      o.solver = by.address;
    } else {
      await time.increase(5 + Math.floor(rnd() * 60));
      await f.relay.tick();
    }
  }
  // Let everything settle: all checks due, all deadlines past, all re-sends done.
  for (let k = 0; k < 12; k++) {
    await time.increase(120);
    await f.relay.tick();
  }
  for (let k = 0; k < 20 && ((await f.hub.decisionsPending()) > 0n || (await f.hub.queueSizes()).checksPending > 0n); k++) {
    await time.increase(30);
    await f.relay.tick();
  }
  return { f, orders, reorgs, phantoms, userStart };
}

/** Checks the money invariants. Returns a list of violations (empty = all good) and a summary. */
async function checkInvariants({ f, orders, userStart }) {
  const violations = [];
  const S = { Open: 1n, Filled: 2n, Final: 3n, Refunded: 4n, Failed: 5n };

  // 1. Every real deposit ends with the user whole: delivered by a real fill, or refunded in full.
  let userLoss = 0n;
  let expectedUserDelta = { [BASE]: 0n, [UNI]: 0n };
  for (const o of orders) {
    const st = (await f.hub.orders(o.id)).status;
    if (o.phantom) {
      if (st === S.Final) violations.push(`phantom order ${o.id} finalised`);
      continue;
    }
    if (st === S.Open || st === S.Filled) violations.push(`order ${o.id} not settled (status ${st})`);
    if (o.filled === "real") {
      if (st !== S.Final) violations.push(`real fill ${o.id} not final (status ${st})`);
      expectedUserDelta[o.params.originChainId] -= o.params.amountIn; // paid, got amountOut on the other chain
    } else {
      if (st !== S.Refunded) violations.push(`unfilled/reorged order ${o.id} not refunded (status ${st})`);
      // refunded orders net to zero for the user
    }
  }
  for (const [chain, tok] of [[BASE, f.tokenA], [UNI, f.tokenB]]) {
    const now = await tok.balanceOf(f.user.address);
    const diff = now - (userStart[chain] + expectedUserDelta[chain]);
    if (diff < 0n) userLoss += -diff;
  }
  if (userLoss > 0n) violations.push(`users lost ${userLoss}`);

  // 2. Each chain's ledger matches the tokens the spoke really holds, minus payouts still in flight.
  for (const [chain, spoke, tok] of [[BASE, f.spokeA, f.tokenA], [UNI, f.spokeB, f.tokenB]]) {
    const bal = await tok.balanceOf(await spoke.getAddress());
    let pending = 0n;
    const n = (await f.hub.queueSizes()).payoutsTotal;
    for (let i = 0n; i < n; i++) {
      const p = await f.hub.payouts(await f.hub.payoutList(i));
      if (p.chainId === chain && !p.done) pending += p.amount;
    }
    const av = await f.hub.available(chain);
    if (av !== BigInt(bal) - pending) violations.push(`chain ${chain}: available ${av} != balance ${bal} - pending ${pending}`);
    if (av < 0n) violations.push(`chain ${chain}: negative available ${av}`);
  }

  // 3. Nothing was left unplaced.
  if ((await f.hub.shortfall()) !== 0n) violations.push(`shortfall ${await f.hub.shortfall()}`);

  // 4. No order repaid its solver more than amountIn (sum of R_REPAY payouts per order).
  const sent = await f.hub.queryFilter(f.hub.filters.PayoutSent());
  const repaid = new Map();
  for (const e of sent) {
    if (e.args.reason !== 0n) continue;
    repaid.set(e.args.orderId, (repaid.get(e.args.orderId) || 0n) + e.args.amount);
  }
  for (const o of orders) {
    if ((repaid.get(o.id) || 0n) > o.params.amountIn) violations.push(`order ${o.id} over-repaid`);
  }

  const debts = (await f.hub.debt(f.solver.address)) + (await f.hub.debt(f.solver2.address));
  return {
    violations,
    summary: {
      orders: orders.length,
      realFills: orders.filter((o) => o.filled === "real").length,
      reorgedFills: orders.filter((o) => o.filled === "reorged").length,
      phantomDeposits: orders.filter((o) => o.phantom).length,
      userLoss: userLoss.toString(),
      reserve: (await f.hub.reserve()).toString(),
      outstandingSolverDebt: debts.toString(),
      repaidOnChosenChain: (await f.hub.repaidOnChosenChain()).toString(),
      repaidElsewhere: (await f.hub.repaidElsewhere()).toString(),
    },
  };
}

module.exports = { runScenario, checkInvariants, prng };
