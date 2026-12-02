#!/usr/bin/env node
// Small admin CLI for the deployed hub.
//   node scripts/hub.js status          ledger, queues, balances
//   node scripts/hub.js cron on|off     start/stop Cron10 ticks (they bill every tick)
//   node scripts/hub.js fund <lREACT>   send lREACT to the hub for reactive transactions
//   node scripts/hub.js delays <baseSec> <uniSec>
const { CHAINS, wallet, provider, contract, loadDeployments, ethers } = require("./lib/chains");

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  const d = loadDeployments();
  if (!d.hub) throw new Error("Deploy first: node scripts/deploy-testnet.js");
  const signer = wallet("DEPLOYER_KEY", "lasna");
  const hub = contract("FloatHub", d.hub.address, signer);

  if (cmd === "cron") {
    const r = await (await hub.setCron(a === "on")).wait();
    console.log(`cron ${a}: ${CHAINS.lasna.txUrl(r.hash)}`);
  } else if (cmd === "fund") {
    const r = await (await signer.sendTransaction({ to: d.hub.address, value: ethers.parseEther(a) })).wait();
    console.log(`funded hub with ${a} lREACT: ${CHAINS.lasna.txUrl(r.hash)}`);
  } else if (cmd === "delays") {
    await (await hub.setCheckDelay(CHAINS.base.chainId, Number(a))).wait();
    await (await hub.setCheckDelay(CHAINS.unichain.chainId, Number(b))).wait();
    console.log(`check delays: Base ${a}s, Unichain ${b}s`);
  } else {
    const fmt = (x) => ethers.formatUnits(x, 6);
    const [open, checks, payouts] = await hub.queueSizes();
    console.log(`hub ${d.hub.address}  balance ${ethers.formatEther(await provider("lasna").getBalance(d.hub.address))} lREACT  cron ${await hub.cronOn()}`);
    console.log(`available  Base ${fmt(await hub.available(CHAINS.base.chainId))}  Unichain ${fmt(await hub.available(CHAINS.unichain.chainId))}`);
    console.log(`reserve ${fmt(await hub.reserve())}  shortfall ${fmt(await hub.shortfall())}`);
    console.log(`repaid on chosen chain ${fmt(await hub.repaidOnChosenChain())}  elsewhere ${fmt(await hub.repaidElsewhere())}`);
    console.log(`orders ${open}  checks pending ${checks}  payouts ${payouts}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
