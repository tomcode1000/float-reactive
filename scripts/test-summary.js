// Runs the suite with mocha's JSON reporter and writes docs/assets/test-summary.json plus a
// shields.io endpoint file the README badge reads.
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const out = execSync("npx hardhat test", {
  env: { ...process.env, MOCHA_REPORTER: "json" },
  maxBuffer: 64 * 1024 * 1024,
  stdio: ["ignore", "pipe", "inherit"],
}).toString();
const json = JSON.parse(out.slice(out.indexOf("{")));
const s = json.stats;
const byFile = {};
for (const t of json.tests) {
  const f = path.basename(t.file || "unknown");
  byFile[f] = (byFile[f] || 0) + 1;
}
const summary = {
  generatedAt: new Date().toISOString(),
  tests: s.tests,
  passing: s.passes,
  failing: s.failures,
  pending: s.pending,
  durationMs: s.duration,
  byFile,
};
fs.mkdirSync("docs/assets", { recursive: true });
fs.writeFileSync("docs/assets/test-summary.json", JSON.stringify(summary, null, 2) + "\n");
fs.writeFileSync(
  "docs/assets/test-badge.json",
  JSON.stringify({ schemaVersion: 1, label: "tests", message: `${s.passes} passing`, color: s.failures ? "red" : "brightgreen" }) + "\n"
);
console.log(JSON.stringify(summary, null, 2));
if (s.failures) process.exit(1);
