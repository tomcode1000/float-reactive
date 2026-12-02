// Shared network config + helpers for the testnet scripts (plain ethers, several chains at once).
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..", "..");
if (fs.existsSync(path.join(ROOT, ".env"))) {
  for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const CHAINS = {
  lasna: {
    name: "Reactive Lasna",
    chainId: 5318007n,
    rpc: process.env.LASNA_RPC || "https://lasna-rpc.rnk.dev/",
    explorer: "https://lasna.reactscan.net",
    txUrl: (h) => `https://lasna.reactscan.net/tx/${h}`,
    logRange: 5000, // max blocks per eth_getLogs the public RPC accepts (probed 2026-12-02)
  },
  base: {
    name: "Base Sepolia",
    chainId: 84532n,
    rpc: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org",
    callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
    explorer: "https://sepolia.basescan.org",
    txUrl: (h) => `https://sepolia.basescan.org/tx/${h}`,
    logRange: 100, // 200 ms blocks; the public RPC returns 413 above a few hundred blocks
    // Safe-head lag measured 2026-12-02: median 57 s, max 65 s (docs/runs/chains-2026-12-02.json).
    checkDelay: Number(process.env.BASE_CHECK_DELAY || 90),
  },
  unichain: {
    name: "Unichain Sepolia",
    chainId: 1301n,
    rpc: process.env.UNICHAIN_SEPOLIA_RPC || "https://sepolia.unichain.org",
    callbackProxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1",
    explorer: "https://sepolia.uniscan.xyz",
    txUrl: (h) => `https://sepolia.uniscan.xyz/tx/${h}`,
    logRange: 1000, // the public RPC returns 400 at 5,000
    // Safe-head lag measured 2026-12-02: median 652 s, max 661 s (docs/runs/chains-2026-12-02.json).
    checkDelay: Number(process.env.UNICHAIN_CHECK_DELAY || 720),
  },
};

// Reactive's faucet: send Base Sepolia ETH, receive lREACT on Lasna at 1 ETH -> 100 lREACT (max 5 ETH per tx).
const LASNA_FAUCET_ON_BASE = "0x2afaFD298b23b62760711756088F75B7409f5967";

const DEPLOYMENTS = path.join(ROOT, "deployments", "testnet.json");

function provider(key) {
  return new ethers.JsonRpcProvider(CHAINS[key].rpc, Number(CHAINS[key].chainId), { staticNetwork: true });
}

function wallet(envKey, chainKey) {
  const k = process.env[envKey];
  if (!k) throw new Error(`${envKey} missing from .env`);
  return new ethers.Wallet(k, provider(chainKey));
}

function artifact(name) {
  const base = path.join(ROOT, "artifacts", "contracts");
  const candidates = [path.join(base, `${name}.sol`, `${name}.json`)];
  if (fs.existsSync(base)) {
    for (const sub of fs.readdirSync(base)) candidates.push(path.join(base, sub, `${name}.sol`, `${name}.json`));
  }
  const p = candidates.find((c) => fs.existsSync(c));
  if (!p) throw new Error(`Missing artifact ${name}: run npx hardhat compile`);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function factory(name, signer) {
  const a = artifact(name);
  return new ethers.ContractFactory(a.abi, a.bytecode, signer);
}

function contract(name, address, runner) {
  return new ethers.Contract(address, artifact(name).abi, runner);
}

function loadDeployments() {
  return fs.existsSync(DEPLOYMENTS) ? JSON.parse(fs.readFileSync(DEPLOYMENTS, "utf8")) : {};
}

function saveDeployments(d) {
  fs.mkdirSync(path.dirname(DEPLOYMENTS), { recursive: true });
  fs.writeFileSync(DEPLOYMENTS, JSON.stringify(d, null, 2) + "\n");
}

module.exports = { CHAINS, LASNA_FAUCET_ON_BASE, ROOT, provider, wallet, artifact, factory, contract, loadDeployments, saveDeployments, ethers };
