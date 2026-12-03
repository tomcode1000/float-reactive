// Float demo-video narration with Fish Audio (library voices only, no cloned real people).
// The key is read from FISH_ENV (default: the Tuesday Never Happened .env) and never printed or copied.
// Output -> video/vo/: one mp3 per cue, guide-track.mp3, narration.srt, cues.md
// Usage: node video/make-vo.mjs [--force]      (needs ffmpeg + ffprobe on PATH)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'video', 'vo');
fs.mkdirSync(OUT, { recursive: true });
const ENV = process.env.FISH_ENV || path.join(ROOT, '..', 'tuesday-never-happened', '.env');
const KEY = (fs.readFileSync(ENV, 'utf8').match(/^FISH_AUDIO_API_KEY=(.*)$/m)?.[1] || '').trim();
if (!KEY) throw new Error('FISH_AUDIO_API_KEY missing');

const VOICE = {
  narrator: '0327fdb5da9e4fd782899a8058c8ae2b', // measured narrator (Fish Audio library voice)
};

// [cue, speaker, planned start (s), text, speed] — the picture for each cue is in docs/VIDEO-SCRIPT.md
const CUES = [
  ['01', 'narrator', 0.8, "Maya runs a small online shop. Her supplier wants to be paid on Unichain, but her money is on Base. She moves two thousand dollars across, and it lands in two seconds.", 0.98],
  ['02', 'narrator', 0, "But her money did not travel. A solver, a trading firm, paid her supplier on Unichain, out of its own pocket. Maya's money stays locked on Base until the solver is paid back.", 0.98],
  ['03', 'narrator', 0, "On Across, that repayment takes about ninety minutes. So to serve thousands of people like Maya, a solver needs millions of dollars sitting idle, just waiting to come back.", 0.98],
  ['04', 'narrator', 0, "Only a few firms can afford that. In real Across data, one solver moved forty-seven percent of the money. Three moved eighty-six. Less competition means worse prices for everyone else.", 0.98],
  ['05', 'narrator', 0, "We built Float. It pays the solver back about two seconds after it pays Maya's supplier, on the chain the solver chooses, using one contract on Reactive Network. Its money is ready for the next customer almost at once.", 0.98],
  ['06', 'narrator', 0, "A user locks money on Base. A solver pays them on Unichain. Reactive sees the fill, and pays the solver back on Unichain, out of money flowing the other way. Its money never has to cross chains.", 1.0],
  ['07', 'narrator', 0, "This is one real order on testnet. Deposit on Base. Fill on Unichain. Reactive decides. And the solver is paid, two seconds after its fill. Every step is a real transaction you can open.", 0.98],
  ['08', 'narrator', 0, "Here is what that does for a small solver. The same thousand dollars, the same real Across orders. Repaid in ninety minutes, it serves forty-five orders, then waits. Repaid by Float, it serves seven hundred and forty-three.", 0.98],
  ['09', 'narrator', 0, "Fast repayment is provisional. Once each chain is safe, Reactive checks both sides again. If a fill disappeared, the user is paid back first, and the solver owes it. Across a hundred and seventy-five injected reorgs, users lost nothing.", 0.98],
  ['10', 'narrator', 0, "Any ERC seventy-six eighty-three solver can fill Float without writing Float code. All nine contracts are source-verified, with ninety-seven tests and an audit in the repository.", 0.98],
  ['11', 'narrator', 0, "Eighty-five live orders, two seconds each. Being a solver should not take a million dollars. With Float, a thousand is enough.", 0.95],
];

async function tts(text, ref, speed) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', model: 's1' },
      body: JSON.stringify({ text, reference_id: ref, format: 'mp3', mp3_bitrate: 192, latency: 'normal', prosody: { speed, volume: 0 } }),
    });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    console.warn(`  attempt ${attempt}: HTTP ${r.status}`);
    await new Promise((res) => setTimeout(res, 1500 * attempt));
  }
  throw new Error('TTS failed');
}
const dur = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
const ts = (s) => {
  const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const placed = [];
let prevEnd = 0;
for (const [cue, who, planned, text, speed] of CUES) {
  const raw = path.join(OUT, `${cue}-${who}.raw.mp3`);
  const file = path.join(OUT, `${cue}-${who}.mp3`);
  if (!fs.existsSync(raw) || process.argv.includes('--force')) {
    process.stdout.write(`cue ${cue} (${who})… `);
    fs.writeFileSync(raw, await tts(text, VOICE[who], speed));
  } else process.stdout.write(`cue ${cue} cached… `);
  execFileSync('ffmpeg', ['-y', '-i', raw, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-b:a', '192k', file], { stdio: 'ignore' });
  const d = dur(file);
  const start = Math.max(planned, prevEnd + 0.75);
  placed.push({ cue, who, text, file, start, d });
  prevEnd = start + d;
  console.log(`${d.toFixed(1)}s @ ${mmss(start)}`);
}

const args = ['-y'];
placed.forEach((p) => args.push('-i', p.file));
const total = prevEnd + 2;
const filters = placed.map((p, i) => `[${i}:a]adelay=${Math.round(p.start * 1000)}|${Math.round(p.start * 1000)},apad[a${i}]`).join(';');
const mix = placed.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${placed.length}:normalize=0,atrim=0:${total.toFixed(2)}[out]`;
args.push('-filter_complex', `${filters};${mix}`, '-map', '[out]', '-ac', '2', '-ar', '48000', '-b:a', '192k', path.join(OUT, 'guide-track.mp3'));
execFileSync('ffmpeg', args, { stdio: 'ignore' });

fs.writeFileSync(path.join(OUT, 'narration.srt'), placed.map((p, i) => `${i + 1}\n${ts(p.start)} --> ${ts(p.start + p.d)}\n${p.text}\n`).join('\n'));
fs.writeFileSync(path.join(OUT, 'cues.md'), `# Narration cue sheet\n\n| Cue | Voice | Starts | Length | Line |\n|---|---|---|---|---|\n${placed.map((p) => `| ${p.cue} | ${p.who} | ${mmss(p.start)} | ${p.d.toFixed(1)}s | ${p.text} |`).join('\n')}\n\nNarration ends at ${mmss(prevEnd)}.\n`);
console.log(`\nDone -> ${OUT}`);
