#!/usr/bin/env node
// Turns coverage/coverage-summary.json (from `npx hardhat coverage`) into a committed snapshot and a
// shields.io endpoint file, so the README's coverage badge comes from a real run, not a typed number.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const src = path.join(ROOT, "coverage", "coverage-summary.json");
if (!fs.existsSync(src)) throw new Error("Run `npx hardhat coverage` first");
const raw = JSON.parse(fs.readFileSync(src, "utf8"));
const files = {};
for (const [f, v] of Object.entries(raw)) {
  if (f === "total") continue;
  files[path.relative(ROOT, f).split(path.sep).join("/")] = { lines: v.lines.pct, statements: v.statements.pct, branches: v.branches.pct, functions: v.functions.pct };
}
const t = raw.total;
const summary = {
  generatedAt: new Date().toISOString(),
  scope: "contracts/ (test mocks excluded)",
  total: { lines: t.lines.pct, statements: t.statements.pct, branches: t.branches.pct, functions: t.functions.pct },
  files,
};
fs.writeFileSync(path.join(ROOT, "docs", "assets", "coverage-summary.json"), JSON.stringify(summary, null, 2) + "\n");
fs.writeFileSync(
  path.join(ROOT, "docs", "assets", "coverage-badge.json"),
  JSON.stringify({ schemaVersion: 1, label: "line coverage", message: `${t.lines.pct}%`, color: t.lines.pct >= 95 ? "brightgreen" : "yellow" }) + "\n"
);
console.log(JSON.stringify(summary.total));
