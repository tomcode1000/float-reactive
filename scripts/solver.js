#!/usr/bin/env node
// Float solver bot. Watches both spokes for new orders and fills them from its own balance on the
// destination chain, asking to be repaid on that same chain (so its money never has to cross chains).
// Anyone can run one: mint fUSD from the faucet token, set SOLVER_KEY, start the bot.
//
// Usage: node scripts/solver.js [--min-fee-bps 0] [--poll-ms 700] [--log docs/runs/solver-<date>.jsonl]
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, wallet, contract, loadDeployments, ethers } = require("./lib/chains");

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const MIN_FEE_BPS = BigInt(arg("--min-fee-bps", "0"));
const POLL_MS = Number(arg("--poll-ms", "700"));
const LOG = arg("--log", path.join(ROOT, "docs", "runs", `solver-${new Date().toISOString().slice(0, 10)}.jsonl`));

async function main() {
  const d = loadDeployments();
  const sides = {};
  for (const [key, spokeKey, tokenKey] of [["base", "spokeBase", "tokenBase"], ["unichain", "spokeUnichain", "tokenUnichain"]]) {
    const w = wallet("SOLVER_KEY", key);
    sides[CHAINS[key].chainId] = {
      key,
      w,
      spoke: contract("FloatSpoke", d[spokeKey].address, w),
      token: contract("FloatUSD", d[tokenKey].address, w),
      from: d[spokeKey].block,
      nonce: await w.getNonce("pending"),
    };
  }
  // Start a little in the past, not at the deploy block: Base makes 5 blocks a second, so catching up
  // from deployment hours later would take thousands of 100-block log queries.
  const LOOKBACK = { base: 4500, unichain: 900 };
  for (const s of Object.values(sides)) {
    const head = await s.w.provider.getBlockNumber();
    s.from = Math.max(s.from, head - LOOKBACK[s.key]);
  }
  const seen = new Set();
  const write = (o) => fs.appendFileSync(LOG, JSON.stringify(o) + "\n");
  console.log(`solver ${sides[CHAINS.base.chainId].w.address} watching both spokes; log ${path.relative(ROOT, LOG)}`);

  async function scan(originId) {
    const s = sides[originId];
    const head = await s.w.provider.getBlockNumber();
    const logs = [];
    // Walk forward in chunks the public RPC accepts (100 blocks on Base Sepolia) until caught up.
    while (s.from <= head) {
      const to = Math.min(head, s.from + CHAINS[s.key].logRange - 1);
      logs.push(...(await s.spoke.queryFilter(s.spoke.filters.Opened(), s.from, to)));
      s.from = to + 1;
    }
    for (const l of logs) {
      const id = l.args.orderId;
      if (seen.has(id)) continue;
      seen.add(id);
      const dest = sides[l.args.destChainId];
      if (!dest) continue;
      const p = {
        originChainId: originId,
        originSpoke: await s.spoke.getAddress(),
        nonce: l.args.nonce,
        user: l.args.user,
        recipient: l.args.recipient,
        destChainId: l.args.destChainId,
        amountIn: l.args.amountIn,
        amountOut: l.args.amountOut,
        fillDeadline: l.args.fillDeadline,
        mode: l.args.mode,
      };
      const feeBps = ((p.amountIn - p.amountOut) * 10000n) / p.amountIn;
      if (feeBps < MIN_FEE_BPS) continue;
      if (BigInt(Math.floor(Date.now() / 1000)) >= p.fillDeadline) continue;
      const bal = await dest.token.balanceOf(dest.w.address);
      if (bal < p.amountOut) {
        console.log(`skip ${id.slice(0, 10)}: need ${ethers.formatUnits(p.amountOut, 6)} on ${dest.key}, have ${ethers.formatUnits(bal, 6)} (waiting for repayment)`);
        seen.delete(id); // try again next round: repayment may have landed
        continue;
      }
      const seenAt = Date.now();
      try {
        const tx = await dest.spoke["fill((uint256,address,uint256,address,address,uint256,uint256,uint256,uint64,uint8),uint256)"](p, p.destChainId, { nonce: dest.nonce++ });
        const r = await tx.wait();
        console.log(`filled ${id.slice(0, 10)} ${ethers.formatUnits(p.amountOut, 6)} fUSD on ${dest.key} (${Date.now() - seenAt} ms) ${CHAINS[dest.key].txUrl(r.hash)}`);
        write({ orderId: id, origin: s.key, dest: dest.key, amountOut: p.amountOut.toString(), openedBlock: l.blockNumber, seenAt, filledTx: r.hash, filledAt: Date.now() });
      } catch (e) {
        dest.nonce = await dest.w.getNonce("pending");
        console.log(`fill failed ${id.slice(0, 10)}: ${e.shortMessage || e.message}`);
      }
    }
  }

  for (;;) {
    for (const id of Object.keys(sides)) {
      try {
        await scan(BigInt(id));
      } catch (e) {
        console.log(`scan error (${sides[id].key}): ${e.shortMessage || e.message}`);
      }
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
