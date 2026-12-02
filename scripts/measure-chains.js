#!/usr/bin/env node
// Measures the chain facts Float's settings rely on and saves the raw readings:
//   - safe-head and finalized lag on Base Sepolia and Unichain Sepolia (sets each chain's check delay)
//   - Lasna gas price and Reactive's fee parameters (sets the cost per order)
//   - the largest eth_getLogs block range each public RPC accepts (sets the scripts' scan chunk)
// Several samples a few seconds apart; writes docs/runs/chains-<date>.json.
//
// Usage: node scripts/measure-chains.js [--samples 5]
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, provider, ethers } = require("./lib/chains");

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const SAMPLES = Number(arg("--samples", "5"));

async function blockAt(p, tag) {
  return p.send("eth_getBlockByNumber", [tag, false]);
}

async function main() {
  const out = { generatedAt: new Date().toISOString(), method: "Public RPCs from scripts/lib/chains.js. Lag = latest block timestamp minus the tagged block's timestamp (same chain's clock, so no cross-chain skew).", chains: {} };
  for (const k of ["base", "unichain"]) {
    const p = provider(k);
    const samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      const [l, s, f] = await Promise.all([blockAt(p, "latest"), blockAt(p, "safe"), blockAt(p, "finalized")]);
      const ts = (b) => Number(b.timestamp);
      samples.push({ latest: Number(l.number), safe: Number(s.number), finalized: Number(f.number), safeLagS: ts(l) - ts(s), finalizedLagS: ts(l) - ts(f) });
      await new Promise((r) => setTimeout(r, 4000));
    }
    const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    out.chains[k] = {
      chainId: Number(CHAINS[k].chainId),
      rpc: CHAINS[k].rpc,
      safeLagSeconds: { median: med(samples.map((x) => x.safeLagS)), max: Math.max(...samples.map((x) => x.safeLagS)) },
      finalizedLagSeconds: { median: med(samples.map((x) => x.finalizedLagS)), max: Math.max(...samples.map((x) => x.finalizedLagS)) },
      configuredCheckDelaySeconds: CHAINS[k].checkDelay,
      samples,
    };
  }

  // Reactive fees
  const lasna = provider("lasna");
  const feeAbi = ["function _gasPriceCoeffPer1000() view returns (uint256)", "function _extraGas() view returns (uint256)", "function _maxChargeGas() view returns (uint256)"];
  const readFees = async (addr, p) => {
    const c = new ethers.Contract(addr, feeAbi, p);
    return { gasPriceCoeffPer1000: Number(await c._gasPriceCoeffPer1000()), extraGas: Number(await c._extraGas()), maxChargeGas: Number(await c._maxChargeGas()) };
  };
  out.reactive = {
    lasnaGasPriceGwei: Number(ethers.formatUnits((await lasna.getFeeData()).gasPrice, "gwei")),
    systemContract: await readFees("0x8888888888888888888888888888888888888888", lasna),
    callbackProxyBase: await readFees(CHAINS.base.callbackProxy, provider("base")),
    callbackProxyUnichain: await readFees(CHAINS.unichain.callbackProxy, provider("unichain")),
    formula: "fee = max(gasprice, basefee) * coeff/1000 * (gasUsed + extraGas)  (Reactive docs, Economy)",
  };

  // eth_getLogs range limits
  out.getLogsRange = {};
  for (const k of ["base", "unichain", "lasna"]) {
    const p = provider(k);
    const head = await p.getBlockNumber();
    const res = {};
    for (const n of [100, 500, 1000, 5000]) {
      try {
        await p.getLogs({ fromBlock: head - n, toBlock: head, address: "0x0000000000000000000000000000000000000001" });
        res[n] = "ok";
      } catch (e) {
        res[n] = (e.shortMessage || e.message).slice(0, 60);
      }
    }
    out.getLogsRange[k] = { tried: res, configured: CHAINS[k].logRange };
  }

  const file = path.join(ROOT, "docs", "runs", `chains-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify({ base: out.chains.base.safeLagSeconds, unichain: out.chains.unichain.safeLagSeconds, baseFinal: out.chains.base.finalizedLagSeconds, uniFinal: out.chains.unichain.finalizedLagSeconds, lasnaGwei: out.reactive.lasnaGasPriceGwei, getLogs: out.getLogsRange }, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
