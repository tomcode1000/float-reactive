# Demo video script (target 2:50, limit 3:00)

The story is the monopoly, not the speed. Every number on screen comes from this repo; sources per line: 0:00 [M2](REFERENCES.md#m2), 0:15 [R1](REFERENCES.md#r1) [R2](REFERENCES.md#r2), 0:40 [C8](REFERENCES.md#c8), 0:55 [M4](REFERENCES.md#m4), 1:50 [M2](REFERENCES.md#m2) [M7](REFERENCES.md#m7), 2:15 [M3](REFERENCES.md#m3).

| Time | Screen | Voice |
|---|---|---|
| 0:00-0:15 | Bar chart of Across relayer shares from `docs/runs/eval-capital.json`: one bar at 47%, top three at 86% | "Almost half the money on Across, an intent-based bridge, is moved by one solver. Not because it's faster. Because it can afford to wait." |
| 0:15-0:40 | Timeline: solver pays the user in ~2 s, then a 90-minute bar fills while it waits to be repaid | "When you bridge, a solver pays you in seconds from its own pocket, then waits about ninety minutes to get your money back. To keep up you need a fortune sitting idle. That is the barrier to entry." |
| 0:40-0:55 | Diagram from the README: Base spoke -> FloatHub on Lasna -> Unichain spoke | "Float repays the solver the moment its fill lands, with one reactive contract on Reactive Omni. No oracle, no messaging network, no bot. And it pays the solver on the chain it chooses, out of escrow flowing the other way." |
| 0:55-1:50 | Live run: orders from `send-orders.js` opening; the solver bot's terminal filling; each fill with three explorer links (fill on Unichain, `react()` on Lasna, payout on Unichain) and a stopwatch. Side lane labelled "simulated: 90-minute repayment" freezes after its bankroll is spent | "Same bankroll, two rules. On the left, a solver repaid on Across's cycle: it runs dry and waits. On the right, a real solver on Float, live on testnet: fill, Reactive, repaid, in two seconds, on the same chain it spent on. It keeps going." |
| 1:50-2:15 | Stamp over the order stream: "REAL ACROSS ORDERS, 2026-12-02, scaled 1/100"; open one `orders-*.jsonl` line and its `acrossDepositTx` on an explorer | "Every order you just watched is a real Across order from that day, scaled down. With a thousand dollars, Float serves ninety-two percent of them. The ninety-minute rule serves forty-five." |
| 2:15-2:35 | `npm run eval:finality` output; then the finality test names scrolling | "Fast repayment is provisional. Reactive checks it again once each chain is safe. If a fill vanished, the user is paid back first and the solver owes it. Fifty random runs, a hundred and seventy-five injected reorgs: users lost zero." |
| 2:35-2:50 | README "For judges" table, CI badge, repo URL, `npm run solver` | "Being a solver shouldn't take a million dollars. With Float, a thousand is enough. Run the solver yourself: one command, faucet money." |

Recording notes: record the live run first, then cut the 90-minute lane over it; show real explorer
pages, not mock-ups; read the latency number from `docs/runs/latency-summary.json` on the day.
