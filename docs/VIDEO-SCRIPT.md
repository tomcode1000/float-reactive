# Float demo film: script (2:47, 1920×1080, 30 fps)

**Maya and her shop are fictional; the numbers are real.**

**One idea the viewer must leave with:** cross-chain solvers wait ~90 minutes to be repaid, so only the rich can
compete; Float repays them in about 2 seconds, so $1,000 is enough.

**Picture rules (no template look):** real screens of the site at laptop size; the camera eases in on whatever
the narration names and back out (one move at a time, 1.2 s, ease in-out); a ring with a short label marks the number
being talked about; each scene settles in with a 0.6 s scale-in; no whip pans or glitch effects. A small label names
each part of the story. Text on screen is the site's own type (Inter, Geist Mono for numbers). Real screens only: the
Float site, block explorers, GitHub. Every number shown is from the repo ([REFERENCES.md](REFERENCES.md)).

**Sound:** one instrumental bed, "Ambient Corporate" by WinnieTheMoog (CC BY 4.0), ducked under the narration
(about 10 dB below the voice); soft UI sounds on visible actions only (a click on the payment button, a pop when a
callout appears, a light whoosh between scenes, a chime on the logo). Narration: one measured Fish Audio library
voice. Credits: [video/CREDITS.md](../video/CREDITS.md).

| # | Time | Section | Picture | Narration |
|---|---|---|---|---|
| 1 | 0:00–0:12 | One transaction | A shop's checkout screen (simple mock in the site's style): "Pay supplier: 2,000 USDC, Base → Unichain". Press. "Received" appears 2 s later | Maya runs a small online shop. Her supplier wants to be paid on Unichain, but her money is on Base. She moves two thousand dollars across, and it lands in two seconds. |
| 2 | 0:12–0:26 | Who really paid | Same screen splits: on the right, a second party appears, "Solver", paying 2,000 on Unichain from its own balance; Maya's 2,000 stays locked on Base | But her money did not travel. A solver, a trading firm, paid her supplier on Unichain out of its own pocket. Maya's money stays locked on Base until the solver is paid back. |
| 3 | 0:26–0:42 | The wait | A clock on the solver's side runs: "repaid in about 90 minutes" (Across); its balance stays tied up | On Across, that repayment takes about ninety minutes. So to serve thousands of people like Maya, a solver needs millions of dollars sitting idle, just waiting to come back. |
| 4 | 0:42–0:55 | The result | Bar chart from the site: top solver 47%, top three 86% (real Across data) | Only a few firms can afford that. In real Across data, one solver moved forty-seven percent of the money. Three moved eighty-six. Less competition means worse prices for everyone else. |
| 4b | 0:55–1:08 | What we built | Site hero: "Solvers, repaid in 2 seconds." The coin arc runs once; logo | We built Float. It pays the solver back about two seconds after it pays Maya's supplier, on the chain the solver chooses, using one contract on Reactive Network. Its money is ready for the next customer almost at once. |
| 5 | 1:08–1:20 | How, in one breath | Site "how it works" diagram drawing itself, steps 1 to 4 | A user locks money on Base. A solver pays them on Unichain. Reactive sees the fill, and pays the solver back on Unichain, out of money flowing the other way. Its money never has to cross chains. |
| 6 | 1:20–1:45 | Live demo | Site "a real loop" replay, step by step, then cut to the real explorer pages: Basescan (deposit), Uniscan (fill), Reactscan (react), Uniscan (paid) | This is one real order on testnet. Deposit on Base. Fill on Unichain. Reactive decides. And the solver is paid, two seconds after its fill. Every step is a real transaction you can open. |
| 7 | 1:45–2:03 | What it changes | Site race at $1,000, both lanes running; the slow lane freezes "Out of money" | Here is what that does to a small solver. Same thousand dollars, the same real Across orders. Repaid in ninety minutes, it serves forty-five orders, then waits. Repaid by Float, it serves seven hundred and forty-three. |
| 8 | 2:03–2:20 | Is it safe | Site "when a chain changes its mind": bars $0 vs $7,191 | Fast repayment is provisional. Once each chain is safe, Reactive checks both sides again. If a fill disappeared, the user is paid back first, and the solver owes it. Across a hundred and seventy-five injected reorgs, users lost nothing. |
| 9 | 2:20–2:33 | Open, and proven | Site "for solvers" (ERC-7683 resolved order), then the README evidence table, CI badge | Any ERC-7683 solver can fill Float without writing Float code. All nine contracts are source-verified, with ninety-seven tests and an audit in the repo. |
| 10 | 2:33–2:47 | Close | Site live numbers "85 orders, 2 s"; then logo on black, URL | Eighty-five live orders, two seconds each. Being a solver should not take a million dollars. With Float, a thousand is enough. |

Word count ≈ 380 (about 2:40 of speech at a measured pace, leaving room to breathe between sections).

## Sources for each claim

0:10 [R1](REFERENCES.md#r1) · 0:30 [M2](REFERENCES.md#m2) · 0:42 [M4](REFERENCES.md#m4) [M13](REFERENCES.md#m13) · 0:56 [C8](REFERENCES.md#c8) ·
1:12 [M4](REFERENCES.md#m4) · 1:40 [M2](REFERENCES.md#m2) · 2:00 [M3](REFERENCES.md#m3) · 2:18 [M11](REFERENCES.md#m11) [M12](REFERENCES.md#m12) [AUDIT](AUDIT.md) · 2:32 [M13](REFERENCES.md#m13)
