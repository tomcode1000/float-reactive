#!/usr/bin/env node
// Prepares the demo wallets after deploy:
//   - sends a little gas ETH from the deployer to the solver and user on Base Sepolia and Unichain Sepolia
//   - mints fUSD (testnet token) to the solver and user and approves the spokes
//   - optionally swaps Base Sepolia ETH for lREACT through Reactive's faucet and tops up the hub
//
// Usage: node scripts/fund-wallets.js [--solver-usd 1000] [--user-usd 5000] [--react-eth 0.1]
const { CHAINS, LASNA_FAUCET_ON_BASE, wallet, contract, loadDeployments, ethers } = require("./lib/chains");

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const SOLVER_USD = Number(arg("--solver-usd", "1000"));
const USER_USD = Number(arg("--user-usd", "5000"));
const REACT_ETH = arg("--react-eth", "0");
const GAS_ETH = arg("--gas-eth", "0.005");

async function mintTo(token, to, usd) {
  let left = ethers.parseUnits(String(usd), 6);
  const cap = ethers.parseUnits("10000", 6);
  while (left > 0n) {
    const amt = left > cap ? cap : left;
    await (await token.mint(to, amt)).wait();
    left -= amt;
  }
}

async function main() {
  if (Number(REACT_ETH) > 0) {
    // lREACT first: the hub deploy on Lasna needs it, so this step works before anything is deployed.
    const dep = wallet("DEPLOYER_KEY", "base");
    const faucet = new ethers.Contract(LASNA_FAUCET_ON_BASE, ["function request(address) payable"], dep);
    const r = await (await faucet.request(dep.address, { value: ethers.parseEther(REACT_ETH) })).wait();
    console.log(`Requested lREACT for ${REACT_ETH} Base Sepolia ETH: ${CHAINS.base.txUrl(r.hash)}`);
    console.log("It arrives on Lasna for the same address within a minute or so.");
  }

  const d = loadDeployments();
  if (!d.spokeBase || !d.spokeUnichain) {
    if (Number(REACT_ETH) > 0) return;
    throw new Error("Deploy first: node scripts/deploy-testnet.js");
  }

  for (const [key, spokeKey, tokenKey] of [["base", "spokeBase", "tokenBase"], ["unichain", "spokeUnichain", "tokenUnichain"]]) {
    const dep = wallet("DEPLOYER_KEY", key);
    const solver = wallet("SOLVER_KEY", key);
    const user = wallet("USER_KEY", key);
    console.log(`\n${CHAINS[key].name}`);
    for (const w of [solver, user]) {
      const bal = await dep.provider.getBalance(w.address);
      if (bal < ethers.parseEther(GAS_ETH) / 2n) {
        await (await dep.sendTransaction({ to: w.address, value: ethers.parseEther(GAS_ETH) })).wait();
        console.log(`  gas -> ${w.address}`);
      }
    }
    const token = contract("FloatUSD", d[tokenKey].address, dep);
    await mintTo(token, solver.address, SOLVER_USD);
    await mintTo(token, user.address, USER_USD);
    console.log(`  minted ${SOLVER_USD} fUSD to solver, ${USER_USD} to user`);
    for (const w of [solver, user]) {
      const t = contract("FloatUSD", d[tokenKey].address, w);
      await (await t.approve(d[spokeKey].address, ethers.MaxUint256)).wait();
    }
    console.log("  approvals set");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
