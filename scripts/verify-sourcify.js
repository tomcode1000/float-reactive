#!/usr/bin/env node
// Verifies every deployed contract on Sourcify (sourcify.dev), the source-verification service Reactive's
// docs use for Lasna; Base Sepolia and Unichain Sepolia are supported too. Sends the exact standard JSON
// input from the Hardhat build, waits for the result and records it in docs/runs/verification-<date>.json.
//
// Usage: node scripts/verify-sourcify.js [--build-info <dir>] [--only spokeBase,spokeUnichain] [--from previous]
//   --from previous   verifies the v1 spokes kept under `previous` in deployments/testnet.json; pair it with
//                     --build-info pointing at a build of the commit they were deployed from.
const fs = require("fs");
const path = require("path");
const { CHAINS, ROOT, loadDeployments } = require("./lib/chains");

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const API = "https://sourcify.dev/server";
const BUILD_DIR = arg("--build-info", path.join(ROOT, "artifacts", "build-info"));
const ONLY = arg("--only", null);
const FROM = arg("--from", null);

function buildFor(identifier) {
  for (const f of fs.readdirSync(BUILD_DIR)) {
    const b = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, f), "utf8"));
    const [file, name] = identifier.split(":");
    if (b.output.contracts[file] && b.output.contracts[file][name]) return b;
  }
  throw new Error(`No build info contains ${identifier}`);
}

async function verify(chainId, address, identifier, creationTx) {
  const b = buildFor(identifier);
  const body = { stdJsonInput: b.input, compilerVersion: b.solcLongVersion, contractIdentifier: identifier };
  if (creationTx) body.creationTransactionHash = creationTx;
  const r = await fetch(`${API}/v2/verify/${chainId}/${address}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return { status: "already verified", match: j.match || null };
  if (!r.ok) return { status: "error", http: r.status, error: j.message || j.customCode || JSON.stringify(j).slice(0, 200) };
  for (let i = 0; i < 40; i++) {
    await new Promise((res) => setTimeout(res, 3000));
    const s = await (await fetch(`${API}/v2/verify/${j.verificationId}`)).json();
    if (s.isJobCompleted) {
      if (s.error) return { status: "failed", error: s.error.message || s.error.customCode };
      return { status: "verified", match: s.contract && (s.contract.match || s.contract.runtimeMatch), verificationId: j.verificationId };
    }
  }
  return { status: "pending", verificationId: j.verificationId };
}

async function main() {
  const d = loadDeployments();
  const src = FROM === "previous" ? d.previous : d;
  const list = [
    ["hub", "lasna", "contracts/FloatHub.sol:FloatHub"],
    ["tokenBase", "base", "contracts/FloatUSD.sol:FloatUSD"],
    ["tokenUnichain", "unichain", "contracts/FloatUSD.sol:FloatUSD"],
    ["spokeBase", "base", "contracts/FloatSpoke.sol:FloatSpoke"],
    ["spokeUnichain", "unichain", "contracts/FloatSpoke.sol:FloatSpoke"],
    ["resolverBase", "base", "contracts/erc7683/FloatResolver.sol:FloatResolver"],
    ["resolverUnichain", "unichain", "contracts/erc7683/FloatResolver.sol:FloatResolver"],
  ].filter(([k]) => src[k] && (!ONLY || ONLY.split(",").includes(k)));
  const out = [];
  for (const [key, chain, id] of list) {
    const c = src[key];
    const res = await verify(Number(CHAINS[chain].chainId), c.address, id, c.tx);
    const url = `https://repo.sourcify.dev/${Number(CHAINS[chain].chainId)}/${c.address}`;
    out.push({ key: (FROM ? `${FROM}.` : "") + key, chain: CHAINS[chain].name, address: c.address, contract: id, ...res, sourcify: url });
    console.log(`${key.padEnd(17)} ${CHAINS[chain].name.padEnd(17)} ${c.address}  ${res.status}${res.match ? " (" + res.match + ")" : ""}${res.error ? " " + res.error : ""}`);
  }
  const file = path.join(ROOT, "docs", "runs", `verification-${new Date().toISOString().slice(0, 10)}.json`);
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { results: [] };
  const merged = [...prev.results.filter((r) => !out.some((o) => o.key === r.key)), ...out];
  fs.writeFileSync(file, JSON.stringify({ generatedAt: new Date().toISOString(), service: API, results: merged }, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
