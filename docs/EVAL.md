# Float evaluation

Three questions, each answered by a script you can run, with its raw output saved in `docs/runs/`.
Assumptions are written next to each number. Where a number is a model rather than a measurement, it says so.
Citations: **R** = outside source, **M** = saved measurement, **C** = code; all listed in [REFERENCES.md](REFERENCES.md).

| # | Question | Script | Output |
|---|---|---|---|
| 1 | With the same small bankroll, how much can a newcomer solver do? | `npm run eval:capital` | [`runs/eval-capital.json`](runs/eval-capital.json) |
| 2 | How often can a solver be repaid on the chain it spent on? | same | same |
| 3 | Do users ever lose money when fills or deposits vanish in a reorg? | `npm run eval:finality` | [`runs/eval-finality.json`](runs/eval-finality.json) |
| 4 | How long is the full loop on testnet? | `npm run latency` | `runs/latency-summary.json` (after the live run) |

## Data

Across's public API (`app.across.to/api/deposits?status=filled`), fetched 2026-12-02, saved unmodified [[M1]](REFERENCES.md#m1):
[`runs/across-2026-12-02/`](runs/across-2026-12-02/). The evals use page 1: **804 priced orders, $473,509, 36.7
minutes** (08:19 to 08:56 UTC). Dollar values use the API's own `inputPriceUsd`.

## 1. Capital: what a small solver can do

**Concentration today** [[M2]](REFERENCES.md#m2). 14 relayers filled these orders. The top one filled **46.6%** of the dollar
volume; the top three **86.1%**. Across's own fill latency in the window: median 2 s, p90 12 s.

**Replay.** A newcomer with a fixed bankroll serves every real order it can afford at that moment, in
the order they happened, and is repaid a fixed delay after each fill. Only the delay changes between rows [[M2]](REFERENCES.md#m2).

| Bankroll | Across (~90 min repayment) | Fast messaging (~2 min) | **Float (2 s, measured live)** |
|---|---|---|---|
| $100 | 13 orders, $100 (1.6%) | 277 orders, $1,581 (34.5%) | **535 orders, $9,632 (66.5%)** |
| $1,000 | 45 orders, $1,000 (5.6%) | 560 orders, $15,575 (69.7%) | **743 orders, $69,247 (92.4%)** |
| $10,000 | 90 orders, $10,000 (11.2%) | 753 orders, $121,980 (93.7%) | **790 orders, $185,650 (98.3%)** |

Percentages are the share of all 804 orders.

**Assumptions, honestly:**
- The newcomer wins every order it can afford, under every regime alike. Real solvers compete; this
  isolates the effect of repayment speed on what a bankroll *can* serve.
- Funds are treated as interchangeable across chains here. Whether the money comes back on the right
  chain is question 2.
- 2 s is the live median fill → repaid over 19 testnet orders [[M4]](REFERENCES.md#m4); the script
  reads it from there and says so in its output.
- "~90 min" is Across's documented repayment cycle [[R1]](REFERENCES.md#r1); "~2 min" stands for deBridge-style messaging (its docs
  give under 2 minutes end to end [[R4]](REFERENCES.md#r4)). Neither is a live measurement of those systems.
- One 37-minute window. Other windows will move the numbers.

**Reading it.** Against Across's cycle the difference is the story: the same $1,000 serves 16x the
orders. Against fast messaging the gap is smaller (92% vs 70% of orders at $1,000) but still real, and
Float adds the choice of repayment chain [[C8]](REFERENCES.md#c8), which fast messaging does not [[R4]](REFERENCES.md#r4). Netting itself exists elsewhere in
30-minute epochs [[R5]](REFERENCES.md#r5); Float does it per order, in seconds.

## 2. Netting: repaid on the chain you choose

Each chain's spoke holds escrow from orders that *start* there. A solver asks to be repaid on the
order's destination, where it just spent. It is paid there if that chain holds enough escrow **of the
same token** at that moment; otherwise it waits in line for that chain (in Float it would instead take
the rest on the other chain immediately [[C8]](REFERENCES.md#c8); this measures how often it does not have to) [[M2]](REFERENCES.md#m2).

| Token class | Orders | Instantly | Within 60 s | Within 5 min |
|---|---|---|---|---|
| Stablecoins (USDC, USDT, ...) | 431 | **50.6%** | 55.9% | 63.8% |
| ETH | 373 | 32.7% | 35.1% | 47.5% |

So on real flow, half of stablecoin repayments could land on the chain the solver spent on, with no
bridging. Assumes every solver asks for its spending chain.

## 3. Finality: confirm or claw back

**Method.** 50 seeded random runs on the local Reactive simulator, 40 steps each: users open orders
both ways in INSTANT or SAFE mode, two solvers fill (repaid on their chosen chain), time passes and
Cron ticks run. **15% of fills and 10% of deposits are reorged away**: the transaction is mined, its log
is delivered to the hub, then the chain is rolled back with `evm_revert`, exactly what the hub would
see after a real reorg. Each spoke starts with a 2,000 fUSD reserve. Results [[M3]](REFERENCES.md#m3); the logic under test is
confirm or claw back [[C10]](REFERENCES.md#c10) and checked refunds [[C11]](REFERENCES.md#c11).

| | Float | Naive design (pay on the first log, never check) |
|---|---|---|
| Orders | 796 | same events |
| Reorged fills / vanished deposits | 76 / 99 | same |
| Wrong payments | **0** | **161** |
| User loss | **$0** | **$7,191** |
| Loss to other users' pooled escrow | $0 beyond the reserve, all of it owed back by solvers | **$9,238** |
| Runs with any invariant violation | **0 of 50** | n/a |

Invariants checked after every run: users lost nothing; each chain's ledger equals the tokens its spoke
really holds minus payouts in flight; nothing was left unplaced; no order repaid its solver twice.
Reserve used across all runs: $2,007, exactly equal to solver debt still owed ($2,007). The books balance.

**It found a bug** ([commit `c0a80a8`](https://github.com/tomcode1000/float-reactive/commit/c0a80a8)). The first version refunded expired orders on the deposit log alone. When a reorg
had removed the deposit, that refund paid out money that was never deposited. The invariant test caught
the ledger drifting; refunds now wait for an escrow check (commit `Fix: check the deposit still exists
before refunding an expired order`, with three regression tests).

**Limits.** Reorgs are simulated (testnets don't reorg on request). Solver debt is recovered from future
repayments; a solver that never returns leaves its debt on the reserve, which is the stated limit.

## 4. Latency on testnet

Measured from block timestamps only (1-second resolution), per order: destination fill -> hub reaction on
Lasna -> `Paid` on the repay chain. 19 live orders (real Across orders touching Base, both directions):

| | Median | p95 | Max |
|---|---|---|---|
| Fill → solver repaid | **2 s** | 3 s | 3 s |
| Reactive → paid | 3 s | 3 s | 3 s |

79% repaid on the chain the solver asked for [[M4]](REFERENCES.md#m4). All 19 confirmed final by live finality checks (run before Unichain's
measured safe head, see the correction in the README; delays since raised [[M5]](REFERENCES.md#m5)). Lasna's clock
runs ~1 s behind the L2s, so per-leg splits carry ~1 s of skew; the end-to-end number compares two L2 clocks.
Raw: [`runs/latency-2026-12-02.json`](runs/latency-2026-12-02.json), [`runs/latency-summary.json`](runs/latency-summary.json).

**Benchmark, 2026-12-03** [[M13]](REFERENCES.md#m13): 59 orders, on-chain 1 s median / 3 s max; wall clock (fill submitted →
repayment seen, 400 ms polling) 3.6 s median / 7.5 s p95; 95% repaid on the chosen chain.
