#!/usr/bin/env node
// Small admin CLI for the deployed hub.
//   node scripts/hub.js status          ledger, queues, balances
//   node scripts/hub.js cron 10|100|1000|off   tick every ~10 s / ~2 min / ~17 min, or stop (ticks bill every time)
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
    const topics = {
      10: "0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687",
      100: "0xb49937fb8970e19fd46d48f7e3fb00d659deac0347f79cd7cb542f0fc1503c70",
      1000: "0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4",
      off: 0,
    };
    if (!(a in topics)) throw new Error("cron 10|100|1000|off");
    const r = await (await hub.setCron(topics[a])).wait();
    console.log(`cron ${a}: ${CHAINS.lasna.txUrl(r.hash)}`);
  } else if (cmd === "fund") {
    const r = await (await signer.sendTransaction({ to: d.hub.address, value: ethers.parseEther(a) })).wait();
    console.log(`funded hub with ${a} lREACT: ${CHAINS.lasna.txUrl(r.hash)}`);
  } else if (cmd === "delays") {
    const r1 = await (await hub.setCheckDelay(CHAINS.base.chainId, Number(a))).wait();
    const r2 = await (await hub.setCheckDelay(CHAINS.unichain.chainId, Number(b))).wait();
    console.log(`check delays: Base ${a}s ${CHAINS.lasna.txUrl(r1.hash)}`);
    console.log(`              Unichain ${b}s ${CHAINS.lasna.txUrl(r2.hash)}`);
  } else {
    const fmt = (x) => ethers.formatUnits(x, 6);
    const [open, checks, payouts] = await hub.queueSizes();
    console.log(`hub ${d.hub.address}  balance ${ethers.formatEther(await provider("lasna").getBalance(d.hub.address))} lREACT  cron topic ${await hub.cronTopic()}`);
    console.log(`available  Base ${fmt(await hub.available(CHAINS.base.chainId))}  Unichain ${fmt(await hub.available(CHAINS.unichain.chainId))}`);
    console.log(`reserve ${fmt(await hub.reserve())}  shortfall ${fmt(await hub.shortfall())}`);
    console.log(`repaid on chosen chain ${fmt(await hub.repaidOnChosenChain())}  elsewhere ${fmt(await hub.repaidElsewhere())}`);
    console.log(`orders ${open}  checks pending ${checks}  decisions pending ${await hub.decisionsPending()}  payouts ${payouts}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
