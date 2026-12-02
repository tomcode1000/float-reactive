// One-command local demo, no testnet funds needed: `npm run demo`.
// Runs Float end to end on Hardhat with the local Reactive simulator:
//   1. replays real Across orders touching Base (saved 2026-12-02), scaled down, in both directions
//   2. a newcomer solver with a small bankroll fills them and is repaid seconds later on the chain it spent on
//   3. a reorg removes one fill after the solver was paid; the finality check catches it and the user is made whole
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deployFloat, BASE, UNI, USD } = require("../test/helpers/fixture");

const SCALE = Number(process.env.SCALE || 100);
const ORDERS = Number(process.env.ORDERS || 160);
const BANKROLL = Number(process.env.BANKROLL || 5); // per chain, in fUSD

const fmt = (x) => Number(ethers.formatUnits(x, 6)).toFixed(2);
const name = (c) => (c === BASE ? "Base" : "Unichain");

async function main() {
  const f = await deployFloat({ checkDelay: 30 });
  const newcomer = f.stranger;
  // Give the newcomer only a small bankroll on each chain (it starts with 10,000 from the fixture).
  for (const [chain, tok] of [[BASE, f.tokenA], [UNI, f.tokenB]]) {
    const extra = (await tok.balanceOf(newcomer.address)) - USD(BANKROLL);
    await tok.connect(newcomer).transfer(f.owner.address, extra);
  }
  await f.fundSpoke(BASE, 50); // small reserve
  await f.fundSpoke(UNI, 50);

  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "runs", "across-2026-12-02", "across-deposits-filled-page1.json"), "utf8"));
  const price = (r) => Number(r.inputPriceUsd || r.outputPriceUsd || 0);
  const usd = (r) => {
    const p = price(r);
    const a = BigInt(r.inputAmount);
    return (Number(a) / 10 ** (p > 100 || a > 10n ** 14n ? 18 : 6)) * p;
  };
  const flow = rows
    .filter((r) => (r.originChainId === 8453 || r.destinationChainId === 8453) && price(r))
    .sort((a, b) => Date.parse(a.depositBlockTimestamp) - Date.parse(b.depositBlockTimestamp))
    .filter((r) => usd(r) / SCALE <= BANKROLL)
    .slice(0, ORDERS);

  console.log(`\nFloat local demo: ${flow.length} real Across orders touching Base, 1/${SCALE} size, replayed in both directions.`);
  console.log(`Newcomer solver bankroll: ${BANKROLL} fUSD on each chain.\n`);

  let filled = 0, skipped = 0, volume = 0n;
  let reorgDone = false, reorgOrder = null;
  for (const r of flow) {
    const origin = r.originChainId === 8453 ? BASE : UNI;
    const dest = origin === BASE ? UNI : BASE;
    const amountIn = Math.max(0.01, usd(r) / SCALE);
    const amountOut = +(amountIn * 0.9995).toFixed(6);
    const o = await f.open({ origin, amountIn: amountIn.toFixed(6), amountOut: amountOut.toFixed(6), ttl: 600 });
    await f.relay.settle(o.receipt);
    const destTok = f.tokens[dest];
    if ((await destTok.balanceOf(newcomer.address)) < o.params.amountOut) {
      skipped++;
      continue;
    }
    if (!reorgDone && filled >= 20 && o.params.amountIn >= USD(1)) {
      // A reorg will remove this fill after the newcomer has been repaid.
      await f.relay.drain(await f.fillThenReorg(o.params, { by: newcomer, repay: dest }));
      reorgDone = true;
      reorgOrder = o;
      console.log(`  ! order ${o.id.slice(0, 10)}: filled on ${name(dest)}, repaid, then a reorg removed the fill`);
      continue;
    }
    await f.relay.settle(await f.fill(o.params, { by: newcomer, repay: dest }));
    filled++;
    volume += o.params.amountIn;
    if (filled % 25 === 0) {
      console.log(`  ${String(filled).padStart(3)} orders filled  |  moved ${fmt(volume)} fUSD with a ${BANKROLL}+${BANKROLL} bankroll  |  repaid on chosen chain ${fmt(await f.hub.repaidOnChosenChain())}, elsewhere ${fmt(await f.hub.repaidElsewhere())}`);
    }
    await time.increase(2);
  }

  console.log(`\nFinality checks (Cron ticks after the safe delay)...`);
  const u0 = await f.tokenA.balanceOf(f.user.address);
  const u0b = await f.tokenB.balanceOf(f.user.address);
  await time.increase(31);
  let ticks = 0;
  do {
    await f.relay.tick(); // each tick checks up to 16 orders
    await time.increase(10);
    ticks++;
  } while (((await f.hub.queueSizes()).checksPending > 0n || (await f.hub.decisionsPending()) > 0n) && ticks < 50);
  console.log(`  ${ticks} Cron ticks`);
  const caught = await f.hub.queryFilter(f.hub.filters.ReorgCaught());
  const final = await f.hub.queryFilter(f.hub.filters.OrderFinal());
  const back = (await f.tokenA.balanceOf(f.user.address)) - u0 + ((await f.tokenB.balanceOf(f.user.address)) - u0b);
  console.log(`  ${final.length} orders confirmed final`);
  if (reorgOrder) console.log(`  reorg caught: ${caught.length} | user made whole: +${fmt(back)} fUSD | newcomer now owes ${fmt(await f.hub.debt(newcomer.address))} fUSD, cleared from its next repayments`);

  const endA = await f.tokenA.balanceOf(newcomer.address);
  const endB = await f.tokenB.balanceOf(newcomer.address);
  console.log(`\nResult`);
  console.log(`  newcomer filled ${filled} real orders (${skipped} skipped while waiting), moved ${fmt(volume)} fUSD`);
  console.log(`  bankroll ${BANKROLL}+${BANKROLL} fUSD -> ${fmt(endA)} on Base + ${fmt(endB)} on Unichain`);
  console.log(`  that is ${(Number(fmt(volume)) / (2 * BANKROLL)).toFixed(1)}x its own money, in one pass, without bridging`);
  console.log(`  react() calls: ${f.relay.reactCount}, callbacks: ${f.relay.callbacks.length}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
