#!/usr/bin/env node
// Deploys Float across three testnets. Resumable: every step is saved to deployments/testnet.json and
// skipped on the next run once done.
//
//   1. FloatHub on Reactive Lasna (funded with lREACT for reactive transactions)
//   2. fUSD + FloatSpoke on Base Sepolia (spoke funded with ETH for callbacks)
//   3. fUSD + FloatSpoke on Unichain Sepolia (same)
//   4. hub.addSpoke() for both chains (subscribes the hub to each spoke's events)
//
// Usage: node scripts/deploy-testnet.js
// Env: DEPLOYER_KEY (in .env). Optional: HUB_REACT (default 5), SPOKE_ETH (default 0.01).
const { CHAINS, wallet, factory, contract, loadDeployments, saveDeployments, ethers } = require("./lib/chains");

const HUB_REACT = process.env.HUB_REACT || "5";
const SPOKE_ETH = process.env.SPOKE_ETH || "0.01";

async function step(d, key, fn) {
  if (d[key]) {
    console.log(`= ${key}: ${typeof d[key] === "string" ? d[key] : "done"}`);
    return d[key];
  }
  const v = await fn();
  d[key] = v;
  saveDeployments(d);
  console.log(`+ ${key}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return v;
}

async function deploy(name, signer, args, value) {
  const c = await factory(name, signer).deploy(...args, value ? { value } : {});
  const r = await c.deploymentTransaction().wait();
  return { address: await c.getAddress(), tx: r.hash, block: r.blockNumber };
}

async function main() {
  const d = loadDeployments();
  const lasna = wallet("DEPLOYER_KEY", "lasna");
  const base = wallet("DEPLOYER_KEY", "base");
  const uni = wallet("DEPLOYER_KEY", "unichain");
  console.log(`Deployer ${lasna.address}`);
  for (const [k, w] of [["lasna", lasna], ["base", base], ["unichain", uni]]) {
    console.log(`  ${CHAINS[k].name}: ${ethers.formatEther(await w.provider.getBalance(w.address))}`);
  }
  d.deployer = lasna.address;

  const hub = await step(d, "hub", () => deploy("FloatHub", lasna, [], ethers.parseEther(HUB_REACT)));
  const tokenBase = await step(d, "tokenBase", () => deploy("FloatUSD", base, []));
  const spokeBase = await step(d, "spokeBase", () =>
    deploy("FloatSpoke", base, [CHAINS.base.callbackProxy, hub.address, tokenBase.address, CHAINS.base.chainId], ethers.parseEther(SPOKE_ETH))
  );
  const tokenUni = await step(d, "tokenUnichain", () => deploy("FloatUSD", uni, []));
  const spokeUni = await step(d, "spokeUnichain", () =>
    deploy("FloatSpoke", uni, [CHAINS.unichain.callbackProxy, hub.address, tokenUni.address, CHAINS.unichain.chainId], ethers.parseEther(SPOKE_ETH))
  );

  const h = contract("FloatHub", hub.address, lasna);
  await step(d, "addSpokeBase", async () => {
    const r = await (await h.addSpoke(CHAINS.base.chainId, spokeBase.address, CHAINS.base.checkDelay)).wait();
    return { tx: r.hash, checkDelay: CHAINS.base.checkDelay };
  });
  await step(d, "addSpokeUnichain", async () => {
    const r = await (await h.addSpoke(CHAINS.unichain.chainId, spokeUni.address, CHAINS.unichain.checkDelay)).wait();
    return { tx: r.hash, checkDelay: CHAINS.unichain.checkDelay };
  });
  await step(d, "timers", async () => {
    const r = await (await h.setTimers(120, 120)).wait();
    return { tx: r.hash, refundGrace: 120, resendAfter: 120 };
  });

  console.log("\nDeployed:");
  console.log(`  FloatHub (Lasna)            ${hub.address}  ${CHAINS.lasna.explorer}/address/${hub.address}`);
  console.log(`  FloatSpoke (Base Sepolia)   ${spokeBase.address}  ${CHAINS.base.explorer}/address/${spokeBase.address}`);
  console.log(`  FloatSpoke (Unichain Sep.)  ${spokeUni.address}  ${CHAINS.unichain.explorer}/address/${spokeUni.address}`);
  console.log(`  fUSD Base ${tokenBase.address} / Unichain ${tokenUni.address}`);
  console.log("\nNext: node scripts/hub.js cron 100   (tick every ~2 min), then node scripts/solver.js and node scripts/send-orders.js");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
