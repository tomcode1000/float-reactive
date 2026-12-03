#!/usr/bin/env node
// Checks that every reference in the docs resolves, so no claim points at nothing:
//   - every relative link points to a file or folder that exists
//   - every [[R#]] / [[M#]] / [[C#]] citation has an entry (anchor) in docs/REFERENCES.md
//   - every pinned GitHub permalink (blob/<sha>/path#Lnn) names a file that exists at that commit,
//     and the line exists in it
//   - every #anchor link inside the same file matches a heading
// Runs in CI. Usage: node scripts/check-docs.js
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DOCS = ["README.md", "docs/EVAL.md", "docs/REFERENCES.md", "docs/TESTS.md", "docs/VIDEO-SCRIPT.md", "docs/ERC7683.md", "docs/AUDIT.md"];
const REPO = "https://github.com/tomcode1000/float-reactive/";
const problems = [];

const refs = fs.readFileSync(path.join(ROOT, "docs/REFERENCES.md"), "utf8");
const anchors = new Set([...refs.matchAll(/<a id="([a-z0-9-]+)"><\/a>/g)].map((m) => m[1]));
const slug = (h) => h.trim().toLowerCase().replace(/[^\w\- ]+/g, "").replace(/ /g, "-");

const fileAtCommit = new Map();
function linesAt(sha, p) {
  const key = `${sha}:${p}`;
  if (!fileAtCommit.has(key)) {
    try {
      fileAtCommit.set(key, execSync(`git show ${sha}:${p}`, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString().split("\n"));
    } catch {
      fileAtCommit.set(key, null);
    }
  }
  return fileAtCommit.get(key);
}

let links = 0;
for (const doc of DOCS) {
  const full = path.join(ROOT, doc);
  const text = fs.readFileSync(full, "utf8");
  const headings = new Set(text.split("\n").filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, ""))));
  for (const a of text.matchAll(/<a id="([a-z0-9-]+)"><\/a>/g)) headings.add(a[1]); // explicit anchors count too
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    links++;
    if (/^https?:/.test(target)) {
      if (target.startsWith(REPO + "blob/")) {
        const mm = target.slice((REPO + "blob/").length).match(/^([0-9a-f]{40})\/([^#]+)(?:#L(\d+))?$/);
        if (!mm) {
          problems.push(`${doc}: permalink not pinned to a commit: ${target}`);
          continue;
        }
        const lines = linesAt(mm[1], mm[2]);
        if (!lines) problems.push(`${doc}: ${mm[2]} does not exist at ${mm[1].slice(0, 7)}`);
        else if (mm[3] && Number(mm[3]) > lines.length) problems.push(`${doc}: ${mm[2]}#L${mm[3]} past end of file at ${mm[1].slice(0, 7)}`);
      }
      continue; // other external links are listed in REFERENCES.md with what they support
    }
    const [p, hash] = target.split("#");
    if (p === "") {
      if (hash && !headings.has(hash)) problems.push(`${doc}: no heading for #${hash}`);
      continue;
    }
    const resolved = path.join(path.dirname(full), p);
    if (!fs.existsSync(resolved)) problems.push(`${doc}: missing file ${p}`);
    if (hash && p.endsWith("REFERENCES.md") && !anchors.has(hash)) problems.push(`${doc}: citation #${hash} has no entry in REFERENCES.md`);
  }
}

// Pinned code links: the cited function must actually be on that line.
for (const m of refs.matchAll(/\[`([\w.]+)`\]\(https:\/\/github\.com\/tomcode1000\/float-reactive\/blob\/([0-9a-f]{40})\/([^#)]+)#L(\d+)\)/g)) {
  const name = m[1].split(".").pop();
  const lines = linesAt(m[2], m[3]);
  const line = lines && lines[Number(m[4]) - 1];
  if (!line || !line.includes(name)) problems.push(`REFERENCES.md: ${m[1]} is not on ${m[3]}#L${m[4]} (found: ${line ? line.trim().slice(0, 60) : "nothing"})`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} broken reference(s) out of ${links} links`);
  process.exit(1);
}
fs.writeFileSync(path.join(ROOT, "docs/assets/docs-check.json"), JSON.stringify({ links, docs: DOCS.length }) + "\n"); // read by the website
console.log(`All ${links} links in ${DOCS.length} docs resolve; every citation has a source and every pinned code link lands on its function.`);
