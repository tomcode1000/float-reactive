#!/usr/bin/env node
// Re-pins every code permalink in the docs to a commit (default: HEAD) and moves each `[`fn`](...#Lnn)`
// link to the line where `fn` is now defined. Run after changing contracts, then `node scripts/check-docs.js`.
//
// Usage: node scripts/pin-refs.js [<sha>]
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const sha = process.argv[2] || execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim();
const DOCS = ["README.md", "docs/REFERENCES.md", "docs/ERC7683.md", "docs/EVAL.md"];
const BLOB = /https:\/\/github\.com\/tomcode1000\/float-reactive\/(blob|tree)\/[0-9a-f]{40}/g;

const linesAt = (p) => execSync(`git show ${sha}:${p}`, { cwd: ROOT }).toString().split("\n");

let moved = 0;
for (const doc of DOCS) {
  const file = path.join(ROOT, doc);
  if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, "utf8");
  // Named code links: find the definition line of the name at the new commit.
  text = text.replace(/\[`([\w.]+)`\]\(https:\/\/github\.com\/tomcode1000\/float-reactive\/blob\/[0-9a-f]{40}\/([^#)]+)#L(\d+)\)/g, (m, name, p, line) => {
    const id = name.split(".").pop();
    const lines = linesAt(p);
    const defs = [new RegExp(`function ${id}\\b`), new RegExp(`\\b${id}\\s*=`), new RegExp(`\\b${id}\\b`)];
    let found = -1;
    for (const re of defs) {
      found = lines.findIndex((l) => re.test(l));
      if (found >= 0) break;
    }
    if (found < 0) throw new Error(`${doc}: cannot find ${id} in ${p} at ${sha.slice(0, 7)}`);
    if (found + 1 !== Number(line)) moved++;
    return `[\`${name}\`](https://github.com/tomcode1000/float-reactive/blob/${sha}/${p}#L${found + 1})`;
  });
  text = text.replace(BLOB, (m, kind) => `https://github.com/tomcode1000/float-reactive/${kind}/${sha}`);
  text = text.replace(/pinned to (commit )?\[`[0-9a-f]{7}`\]/g, (m, c) => `pinned to ${c || ""}[\`${sha.slice(0, 7)}\`]`);
  text = text.replace(/\(pinned to `[0-9a-f]{7}`\)/g, `(pinned to \`${sha.slice(0, 7)}\`)`);
  fs.writeFileSync(file, text);
}
console.log(`Pinned code links to ${sha.slice(0, 7)}; ${moved} line numbers moved.`);
