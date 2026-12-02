#!/usr/bin/env node
// Replays real Across order flow on the Float testnet deployment.
//
// Source: Across deposits saved on 2026-12-02 (docs/runs/across-2026-12-02/). Every Across order that
// left Base becomes a Base Sepolia -> Unichain Sepolia order; every order that arrived on Base becomes
// Unichain Sepolia -> Base Sepolia. Amounts are divided by --scale, the real fee ratio is kept, and the
// real spacing between orders is kept, sped up by --speed. Each testnet order records the Across
// deposit tx it copies, so anyone can check the flow is real.
//
// Usage: node scripts/send-orders.js [--scale 100] [--speed 10] [--limit 300] [--skip 0] [--ttl 300] [--mode 0]
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, wallet, contract, loadDeployments, ethers } = require("./lib/chains");

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const SCALE = Number(arg("--scale", "100"));
const SPEED = Number(arg("--speed", "10"));
const LIMIT = Number(arg("--limit", "300"));
const SKIP = Number(arg("--skip", "0")); // orders already replayed in an earlier run
const TTL = Number(arg("--ttl", "300"));
const MODE = Number(arg("--mode", "0"));
const LOG = path.join(ROOT, "docs", "runs", `orders-${new Date().toISOString().slice(0, 10)}.jsonl`);

const price = (r) => Number(r.inputPriceUsd || r.outputPriceUsd || 0);
function usd(r, field = "inputAmount") {
  const p = price(r);
  if (!p) return null;
  const a = BigInt(r[field] || r.inputAmount);
  const dec = p > 100 || a > 10n ** 14n ? 18 : 6;
  return (Number(a) / 10 ** dec) * p;
}

function loadFlow() {
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "runs", "across-2026-12-02", "across-deposits-filled-page1.json"), "utf8"));
  return rows
    .filter((r) => (r.originChainId === 8453 || r.destinationChainId === 8453) && usd(r) !== null)
    .map((r) => {
      const inUsd = usd(r);
      // Keep the real fee ratio when input and output are the same kind of token, else 5 bps.
      let feeRatio = 0.0005;
      if (r.inputToken && r.outputToken && Number(r.outputAmount) > 0 && price(r) && Number(r.outputPriceUsd || 0)) {
        const ratio = 1 - Number(r.outputAmount) / Number(r.inputAmount);
        if (ratio >= 0 && ratio < 0.05) feeRatio = ratio;
      }
      return { t: Date.parse(r.depositBlockTimestamp) / 1000, fromBase: r.originChainId === 8453, usd: inUsd, feeRatio, acrossDepositTx: r.depositTxHash, acrossOrigin: r.originChainId, acrossDest: r.destinationChainId };
    })
    .sort((a, b) => a.t - b.t)
    .slice(SKIP, SKIP + LIMIT);
}

async function main() {
  const d = loadDeployments();
  const flow = loadFlow();
  const sides = {
    base: { w: wallet("USER_KEY", "base"), spoke: null, dest: CHAINS.unichain.chainId },
    unichain: { w: wallet("USER_KEY", "unichain"), spoke: null, dest: CHAINS.base.chainId },
  };
  sides.base.spoke = contract("FloatSpoke", d.spokeBase.address, sides.base.w);
  sides.unichain.spoke = contract("FloatSpoke", d.spokeUnichain.address, sides.unichain.w);
  for (const s of Object.values(sides)) s.nonce = await s.w.getNonce("pending");

  console.log(`Replaying ${flow.length} real Across orders touching Base (1/${SCALE} size, ${SPEED}x speed) -> ${path.relative(ROOT, LOG)}`);
  const t0 = flow[0].t;
  const start = Date.now();
  let sent = 0;
  const pending = [];
  for (const o of flow) {
    const due = start + ((o.t - t0) * 1000) / SPEED;
    const wait = due - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const side = o.fromBase ? sides.base : sides.unichain;
    const amountIn = ethers.parseUnits(Math.max(0.01, o.usd / SCALE).toFixed(6), 6);
    const fee = BigInt(Math.floor(Number(amountIn) * o.feeRatio));
    const amountOut = amountIn - fee > 0n ? amountIn - fee : amountIn;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + TTL);
    const p = side.spoke
      .open(side.dest, side.w.address, amountIn, amountOut, deadline, MODE, { nonce: side.nonce++ })
      .then(async (tx) => {
        const r = await tx.wait();
        const ev = r.logs.map((l) => { try { return side.spoke.interface.parseLog(l); } catch { return null; } }).find((x) => x && x.name === "Opened");
        fs.appendFileSync(LOG, JSON.stringify({ orderId: ev.args.orderId, origin: o.fromBase ? "base" : "unichain", amountIn: amountIn.toString(), amountOut: amountOut.toString(), openTx: r.hash, sentAt: Date.now(), replays: { acrossDepositTx: o.acrossDepositTx, originChainId: o.acrossOrigin, destinationChainId: o.acrossDest, usd: +o.usd.toFixed(2) } }) + "\n");
        sent++;
        if (sent % 10 === 0) console.log(`  ${sent}/${flow.length} opened`);
      })
      .catch(async (e) => {
        console.log(`open failed: ${e.shortMessage || e.message}`);
        side.nonce = await side.w.getNonce("pending");
      });
    pending.push(p);
  }
  await Promise.all(pending);
  console.log(`Done: ${sent} orders opened in ${((Date.now() - start) / 1000).toFixed(0)} s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
