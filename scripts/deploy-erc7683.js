#!/usr/bin/env node
// Upgrade the testnet deployment for ERC-7683: new spokes (with fill(order, repayChain, repayTo)) and a
// FloatResolver on each chain, wired to the existing hub and tokens. The previous spokes are kept on
// record under `previous` in deployments/testnet.json. Resumable like deploy-testnet.js.
//
// Usage: node scripts/deploy-erc7683.js   (SPOKE_ETH=0.0005 by default)
const { CHAINS, wallet, factory, contract, loadDeployments, saveDeployments, ethers } = require("./lib/chains");

const SPOKE_ETH = process.env.SPOKE_ETH || "0.0005";

async function deploy(name, signer, args, value) {
  const c = await factory(name, signer).deploy(...args, value ? { value } : {});
  const r = await c.deploymentTransaction().wait();
  return { address: await c.getAddress(), tx: r.hash, block: r.blockNumber };
}

async function main() {
  const d = loadDeployments();
  if (!d.hub) throw new Error("Deploy the hub first: node scripts/deploy-testnet.js");
  d.v2 ||= {};
  const save = () => saveDeployments(d);
  const step = async (key, fn) => {
    if (d.v2[key]) return d.v2[key];
    d.v2[key] = await fn();
    save();
    console.log(`+ ${key}: ${JSON.stringify(d.v2[key])}`);
    return d.v2[key];
  };
  const base = wallet("DEPLOYER_KEY", "base");
  const uni = wallet("DEPLOYER_KEY", "unichain");
  const lasna = wallet("DEPLOYER_KEY", "lasna");

  const spokeBase = await step("spokeBase", () => deploy("FloatSpoke", base, [CHAINS.base.callbackProxy, d.hub.address, d.tokenBase.address, CHAINS.base.chainId], ethers.parseEther(SPOKE_ETH)));
  const spokeUni = await step("spokeUnichain", () => deploy("FloatSpoke", uni, [CHAINS.unichain.callbackProxy, d.hub.address, d.tokenUnichain.address, CHAINS.unichain.chainId], ethers.parseEther(SPOKE_ETH)));

  for (const [key, w] of [["resolverBase", base], ["resolverUnichain", uni]]) {
    const r = await step(key, () => deploy("FloatResolver", w, []));
    await step(`${key}Config`, async () => {
      const c = contract("FloatResolver", r.address, w);
      const t1 = await (await c.setChain(CHAINS.base.chainId, spokeBase.address, d.tokenBase.address)).wait();
      const t2 = await (await c.setChain(CHAINS.unichain.chainId, spokeUni.address, d.tokenUnichain.address)).wait();
      return { txs: [t1.hash, t2.hash] };
    });
  }

  const hub = contract("FloatHub", d.hub.address, lasna);
  await step("addSpokeBase", async () => {
    const r = await (await hub.addSpoke(CHAINS.base.chainId, spokeBase.address, CHAINS.base.checkDelay)).wait();
    return { tx: r.hash, checkDelay: CHAINS.base.checkDelay };
  });
  await step("addSpokeUnichain", async () => {
    const r = await (await hub.addSpoke(CHAINS.unichain.chainId, spokeUni.address, CHAINS.unichain.checkDelay)).wait();
    return { tx: r.hash, checkDelay: CHAINS.unichain.checkDelay };
  });

  // Make the v2 spokes the active ones for every other script; keep v1 on record.
  if (!d.previous) {
    d.previous = { spokeBase: d.spokeBase, spokeUnichain: d.spokeUnichain, note: "v1 spokes (two-argument fill only), used for the first 19 live orders" };
    d.spokeBase = spokeBase;
    d.spokeUnichain = spokeUni;
    d.resolverBase = d.v2.resolverBase;
    d.resolverUnichain = d.v2.resolverUnichain;
    save();
  }
  console.log(`\nActive spokes: Base ${d.spokeBase.address}, Unichain ${d.spokeUnichain.address}`);
  console.log(`Resolvers: Base ${d.resolverBase.address}, Unichain ${d.resolverUnichain.address}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
