#!/usr/bin/env node
// Captures every shot for the demo film at 1920x1080 with the headless Chrome that HyperFrames ships.
// Site shots use the site's ?shot capture mode (one section, at the top). Explorer shots are the real
// transactions of the replayed order. Output: video/film/assets/shots/*.png
// Usage: node video/capture-shots.js   (with the site served at http://127.0.0.1:5188)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(__dirname, "film", "assets", "shots");
fs.mkdirSync(OUT, { recursive: true });
const CHROME_DIR = path.join(os.homedir(), ".cache", "hyperframes", "chrome", "chrome-headless-shell");
const version = fs.readdirSync(CHROME_DIR).sort().pop();
const CHROME = path.join(CHROME_DIR, version, "chrome-headless-shell-win64", "chrome-headless-shell.exe");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "float-shots-"));
const SITE = "http://127.0.0.1:5188/";
const replay = JSON.parse(fs.readFileSync(path.join(ROOT, "web", "data", "replay.json"), "utf8"));
// Etherscan-family explorers show a Cloudflare bot check to headless browsers, so Base and Unichain
// transactions are photographed on Blockscout, the other public explorer for both chains.
const hash = (u) => u.split("/").pop();
const tx = replay.steps.map((s) => s.tx);
tx[0] = `https://base-sepolia.blockscout.com/tx/${hash(tx[0])}`;
tx[1] = `https://unichain-sepolia.blockscout.com/tx/${hash(tx[1])}`;
tx[3] = `https://unichain-sepolia.blockscout.com/tx/${hash(tx[3])}`;
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;

const shots = [
  ["s05-hero", SITE],
  ...[1, 2, 3, 4].map((n) => [`s06-how${n}`, `${SITE}?shot#how/${n}`]),
  ...[1, 2, 3, 4, 5, 6].map((n) => [`s07-replay${n}`, `${SITE}?shot#replay/${n}`]),
  ["s08-race1", `${SITE}?shot#race/0.12`],
  ["s08-race2", `${SITE}?shot#race/0.5`],
  ["s08-race3", `${SITE}?shot#race/1`],
  ["s09-final", `${SITE}?shot#finality`],
  ["s10-solvers", `${SITE}?shot#solvers`],
  ["s11-live", `${SITE}?shot#live`, 20000],
  ["s07-tx1-base", tx[0], 30000],
  ["s07-tx2-uni", tx[1], 30000],
  ["s07-tx3-lasna", tx[2], 15000],
  ["s07-tx4-uni", tx[3], 30000],
  ["s10-github", "https://github.com/tomcode1000/float-reactive", 12000],
];

for (const [name, url, budget = 9000] of shots) {
  if (only && !only.test(name)) continue;
  const file = path.join(OUT, `${name}.png`);
  // Site shots: a 1280 x 720 page at 1.5x pixel density, so the site fills the 1920 x 1080 frame the way
  // it does on a laptop screen. Other pages: 1920 x 1080 at 1x.
  const site = url.startsWith(SITE);
  const size = site ? ["--window-size=1280,720", "--force-device-scale-factor=1.5"] : ["--window-size=1920,1080"];
  const r = spawnSync(CHROME, ["--disable-gpu", "--hide-scrollbars", `--user-data-dir=${path.join(TMP, name)}`, ...size, `--virtual-time-budget=${budget}`, `--screenshot=${file}`, url], { timeout: 90000 });
  const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
  console.log(`${name.padEnd(16)} ${bytes ? Math.round(bytes / 1024) + " KB" : "FAILED " + (r.stderr || "").toString().slice(0, 80)}`);
}
