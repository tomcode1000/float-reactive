# Float: be a cross-chain solver with $1,000, not $1,000,000

[![CI](https://github.com/tomcode1000/float-reactive/actions/workflows/ci.yml/badge.svg)](https://github.com/tomcode1000/float-reactive/actions/workflows/ci.yml)
[![CodeQL](https://github.com/tomcode1000/float-reactive/actions/workflows/codeql.yml/badge.svg)](https://github.com/tomcode1000/float-reactive/actions/workflows/codeql.yml)
[![tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/tomcode1000/float-reactive/main/docs/assets/test-badge.json)](docs/assets/test-summary.json)
[![coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/tomcode1000/float-reactive/main/docs/assets/coverage-badge.json)](docs/assets/coverage-summary.json)
![Reactive Omni](https://img.shields.io/badge/Reactive-Omni%20%C2%B7%20Lasna-6d28d9)
![chains](https://img.shields.io/badge/chains-Base%20Sepolia%20%C2%B7%20Unichain%20Sepolia-2563eb)
![track](https://img.shields.io/badge/track-Every%20Second%20Counts-f59e0b)
[![live site](https://img.shields.io/badge/live%20site-float.54--255--109--186.sslip.io-59d499)](https://float.54-255-109-186.sslip.io/)

![Float: the site's hero, with the loop between Unichain, Reactive and Base drawn underneath](docs/media/site-hero.png)

**Built for the [Reactive Omni Buildathon](https://dorahacks.io/hackathon/reactive-omni-buildathon/detail), track Every Second Counts.**
**Website:** [float.54-255-109-186.sslip.io](https://float.54-255-109-186.sslip.io/) · **Demo video:** [youtu.be/zg1XHbOMQB0](https://youtu.be/zg1XHbOMQB0) · **Live on testnet:** [solvers repaid in **2 s** median over 19 live orders, with every transaction](#live-on-testnet) · **Run it locally in one command:** `npm run demo`

When you move money between blockchains today, a *solver* pays you on the new chain within
seconds, out of its own pocket, and then waits to get your money back [[R6]](docs/REFERENCES.md#r6). On Across, an
intent-based bridge, that wait is **about 90 minutes** [[R1]](docs/REFERENCES.md#r1). To keep serving people, a solver needs
a pile of idle cash [[R2]](docs/REFERENCES.md#r2) [[R3]](docs/REFERENCES.md#r3), so a handful of well-funded solvers fill almost everything: in the real
Across data in this repo, **one solver filled 47% of the volume and the top three filled 86%** [[M2]](docs/REFERENCES.md#m2).

Every claim on this page cites its source: **R** = outside source, **M** = our saved measurement,
**C** = the line of code. All of them are listed in [docs/REFERENCES.md](docs/REFERENCES.md).

**Float repays the solver seconds after its fill lands, on the chain it chooses** [[M4]](docs/REFERENCES.md#m4), using a
reactive contract on Reactive Network [[C7]](docs/REFERENCES.md#c7) [[C8]](docs/REFERENCES.md#c8). The solver's money comes straight back, ready for the
next customer, and it never has to bridge its own inventory when flow runs both ways [[M2]](docs/REFERENCES.md#m2).

> Live on testnet, solvers are repaid **2 seconds** (median) after their fill [[M4]](docs/REFERENCES.md#m4). Replaying 804 real Across orders with a $1,000 bankroll: **45 orders** under Across's 90-minute repayment, **743 orders (92% of all orders)** under Float [[M2]](docs/REFERENCES.md#m2). ([eval](docs/EVAL.md))

### Is it safe?

Paying a solver in 2 seconds means paying before the chains are final, so Float treats every fast repayment as
provisional and checks it again:

- **Every repayment is re-checked** on both chains once each chain's measured safe delay has passed (57 s on Base,
  about 11 min on Unichain) [[M5]](docs/REFERENCES.md#m5). If a fill vanished in a reorg, **the user is made whole first** and the solver owes
  it back [[C10]](docs/REFERENCES.md#c10).
- **Measured, not promised:** 50 random runs with 175 injected reorgs, **users lost $0**. The same traffic with no
  checks would have made 161 wrong payments and cost users $7,191 ([EVAL.md, part 3](docs/EVAL.md#3-finality-confirm-or-claw-back)).
- **Nothing can be faked:** callbacks only from Reactive's proxy and our own hub; logs only from registered spokes on
  their own chain ([risk table](#what-float-trusts-and-the-risks-it-handles)).
- **Refunds, retries and shortfalls are checked too:** no refund without checking the deposit still exists (a bug our
  fuzz test found, now fixed); payouts are idempotent and re-sent until delivered; a shortfall is queued, never dropped.
- **Reviewed:** 97 tests with 100% line coverage of the contracts, Slither with 0 high-severity findings, CodeQL on
  every push, and a manual review of every money path ([AUDIT.md](docs/AUDIT.md), [tests](#tests)).
- **Live:** all 85 testnet orders were confirmed final by these checks. Reorgs themselves are simulated in tests,
  because the testnets don't reorg on request ([what is live](#what-is-live-and-what-is-not)).

Every risk, who would carry it, and the test that proves the fix: [What Float trusts, and the risks it handles](#what-float-trusts-and-the-risks-it-handles).

## Who it's for, and how they run it

Float is infrastructure: contracts plus an open solver bot. Nobody "uses Float" in an app; they build on it.

| Who | What they get | How they run it |
|---|---|---|
| **Solvers** | Repaid about 2 s after each fill, on the chain they spent on, so a small bankroll goes far | `npm install`, then `node scripts/solver.js` ([steps](#4-run-a-solver)); any ERC-7683 solver can use `node scripts/solver-7683.js` ([docs/ERC7683.md](docs/ERC7683.md)) |
| **Bridges, wallets, intent apps** | Fast, checked settlement without running an oracle or relayers | Send orders with `FloatSpoke.open(destChain, recipient, amountIn, amountOut, deadline, mode)`; addresses in [`deployments/testnet.json`](deployments/testnet.json) |
| **Anyone checking it** | The whole system on your machine, no wallet or funds | `git clone --recurse-submodules https://github.com/tomcode1000/float-reactive && cd float-reactive && npm install && npm run demo`; `npm test` for the 97 tests |
| **Visitors** | The race, a real loop step by step, every number linked | The website in [`web/`](web/) (`npm run site:serve`, then http://127.0.0.1:5188) |

## Contents

- [Is it safe?](#is-it-safe)
- [For judges: every claim, with its evidence](#for-judges-every-claim-with-its-evidence)
- [The hackathon's requirements, one by one](#the-hackathons-requirements-one-by-one)
- [Try it](#try-it)
- [How it works](#how-it-works)
- [Why it needs Reactive Omni](#why-it-needs-reactive-omni)
- [What Float trusts, and the risks it handles](#what-float-trusts-and-the-risks-it-handles)
- [What is live, and what is not](#what-is-live-and-what-is-not)
- [Run it yourself](#run-it-yourself)
- [Tests](#tests)
- [Layout](#layout)
- [ERC-7683](docs/ERC7683.md)

## For judges: every claim, with its evidence

| Claim | Evidence |
|---|---|
| Solver volume is concentrated: top solver 47%, top 3 86% (real Across data, 2026-12-02) | [eval output](docs/runs/eval-capital.json) from [saved Across API pages](docs/runs/across-2026-12-02/); script [`scripts/eval-capital.js`](scripts/eval-capital.js) |
| With $1,000, a solver serves 45 real orders under a 90-minute repayment cycle, 560 under ~2-minute messaging, **743 (92%) under Float** (using the live 2 s) | [EVAL.md, part 1](docs/EVAL.md#1-capital-what-a-small-solver-can-do) |
| Netting works on real flow: 51% of stablecoin orders could be repaid **instantly** on the chain the solver spent on (token-matched) | [EVAL.md, part 2](docs/EVAL.md#2-netting-repaid-on-the-chain-you-choose) |
| The reactive contract decides who is paid, on which chain, from whose escrow | [`contracts/FloatHub.sol`](contracts/FloatHub.sol) `_applyFill`, `_repaySolver`, `_distribute`; tests under "netting" in [`test/hub.test.js`](test/hub.test.js) |
| Every fast repayment is checked again once the chain is safe; a vanished fill or deposit is caught | [`FloatHub._sendDueChecks` / `_resolve`](contracts/FloatHub.sol), [`FloatSpoke.check`](contracts/FloatSpoke.sol); [`test/finality.test.js`](test/finality.test.js) simulates real reorgs with `evm_snapshot`/`evm_revert` |
| **0 user loss over 50 random runs with 175 injected reorgs**; a naive design would have made 161 wrong payments (users -$7,191, pool -$9,238) | [EVAL.md, part 3](docs/EVAL.md#3-finality-confirm-or-claw-back), [raw run](docs/runs/eval-finality.json) |
| The fuzz test found a real bug (refunding a deposit a reorg had removed); fixed with a regression test | commit `Fix: check the deposit still exists before refunding an expired order`; tests under "refunds are checked too" |
| A refund can never race a fill | Spoke refuses fills after the deadline; hub refunds only after deadline + grace + an escrow check. Test `accepts a fill exactly at the deadline and refuses one a second later` |
| Callbacks only come from the hub, through Reactive's proxy | `onlyServiceProvider` + `onlyCallbackSender` on every callback; tests `rejects a payout called directly by anyone`, `...from a reactive contract that is not the hub` |
| Full loop live on testnet: **85 orders, fill → repaid 2 s median and 3 s worst on-chain; 3.6 s median by wall clock** [[M13]](docs/REFERENCES.md#m13); first run of 19 orders: 79% repaid on the chosen chain; all 19 confirmed final by live checks | [Live on testnet](#live-on-testnet), [per-order record with tx links](docs/runs/latency-2026-12-02.json) |
| 97 tests, every one listed and linked to its line; contracts at 100% line, 100% function, 87% branch coverage; CI and CodeQL on every push; every `react()` proven under Reactive's 900,000-gas cap | [docs/TESTS.md](docs/TESTS.md), [test summary](docs/assets/test-summary.json), [coverage summary](docs/assets/coverage-summary.json), [CI](.github/workflows/ci.yml), [CodeQL](.github/workflows/codeql.yml) |

| **Any ERC-7683 solver can fill Float orders**: `FloatResolver` returns each order as the standard's steps, variables, payments and named assumptions; a generic executor with no Float code filled 7 live orders from that output alone, each repaid to the solver's chosen address in 2 s median | [docs/ERC7683.md](docs/ERC7683.md) [[R6]](docs/REFERENCES.md#r6) [[C14]](docs/REFERENCES.md#c14) [[C15]](docs/REFERENCES.md#c15) [[M11]](docs/REFERENCES.md#m11) |

| All 9 deployed contracts are source-verified on Sourcify with an **exact match** (deployed bytecode = this repo's source) | [verification record](docs/runs/verification-2026-12-03.json), e.g. [FloatHub on Sourcify](https://repo.sourcify.dev/5318007/0x0a28c3be81550177BE5e9cE5Bcbd57727755165c) [[M12]](docs/REFERENCES.md#m12) |

| Security review: Slither finds **0 high-severity issues** (60 results, every one triaged), plus a manual review of every money path and the trust assumptions stated plainly; Slither runs in CI | [docs/AUDIT.md](docs/AUDIT.md), [raw report](docs/runs/slither-2026-12-03.json) |

Sources for every outside fact: [docs/REFERENCES.md](docs/REFERENCES.md).

## The hackathon's requirements, one by one

| Requirement (from the buildathon page [[R12]](docs/REFERENCES.md#r12)) | Where |
|---|---|
| Track Every Second Counts: time-sensitive DeFi on Unichain Sepolia and/or Base Sepolia | Both: orders open on one and are filled on the other |
| Reactive mainnet or Lasna testnet | `FloatHub` runs on Lasna |
| Reactive transactions and the callbacks they trigger, on-chain | Every order: fill on one chain -> `react()` on Lasna -> `payout` callback on the repay chain. See [Live on testnet](#live-on-testnet) |
| The reactive contract does real work, not bolted on | It holds the only ledger of escrow across chains and makes every payment decision: netting and splits [[C8]](docs/REFERENCES.md#c8), checks [[C12]](docs/REFERENCES.md#c12), claw-back [[C10]](docs/REFERENCES.md#c10), refunds [[C11]](docs/REFERENCES.md#c11). Without Reactive this needs an optimistic oracle [[R1]](docs/REFERENCES.md#r1) or a messaging network plus a relayer bot [[R4]](docs/REFERENCES.md#r4) |
| Latency numbers measured across the full loop | `npm run latency` -> [`docs/runs/latency-summary.json`](docs/runs/) (median, p90, p95 per leg) |
| Public repository | This one, MIT |
| Deployed contract addresses | [Live on testnet](#live-on-testnet), also [`deployments/testnet.json`](deployments/) |
| Transaction hashes showing the full loop | [Live on testnet](#live-on-testnet) |
| Demo video under 3 minutes | Link at the top (script: [docs/VIDEO-SCRIPT.md](docs/VIDEO-SCRIPT.md)) |
| Built during the event | First commit 2026-12-02; Reactive's library is a dependency (git submodule) |
| Base Sepolia: timestamps, not block counts | Every timer (deadline [[C3]](docs/REFERENCES.md#c3), grace and refund [[C11]](docs/REFERENCES.md#c11), check delay [[C7]](docs/REFERENCES.md#c7), re-send [[C12]](docs/REFERENCES.md#c12)) is in seconds; no block counts anywhere |

## Try it

| You want to | Do this | Takes |
|---|---|---|
| See the whole system run, no wallet or funds | `npm install && npm run demo` | ~1 min |
| Check every claim yourself | `npm test`, `npm run eval:capital`, `npm run eval:finality` | ~3 min |
| Watch the live loop on testnet | Follow the transaction links in [Live on testnet](#live-on-testnet) | 1 min |
| Be a solver on the live deployment | Mint fUSD from the test token, then `npm run solver` ([steps](#4-run-a-solver)) | 5 min |
| Fill Float with a generic ERC-7683 solver | `node scripts/solver-7683.js` ([how it works](docs/ERC7683.md)) | 5 min |

What `npm run demo` prints (abridged, from a real run):

```
Float local demo: 159 real Across orders touching Base, 1/100 size, replayed in both directions.
Newcomer solver bankroll: 5 fUSD on each chain.

   50 orders filled  |  moved 17.55 fUSD with a 5+5 bankroll  |  repaid on chosen chain 19.65, elsewhere 0.00
  ! order 0x02d6af67: filled on Base, repaid, then a reorg removed the fill
  150 orders filled  |  moved 81.97 fUSD with a 5+5 bankroll  |  repaid on chosen chain 84.07, elsewhere 0.00

Finality checks (Cron ticks after the safe delay)...
  159 orders confirmed final
  reorg caught: 1 | user made whole: +2.10 fUSD | newcomer now owes 2.10 fUSD, cleared from its next repayments

Result
  newcomer filled 159 real orders, moved 93.91 fUSD
  that is 9.4x its own money, in one pass, without bridging
```

## How it works

```
   Base Sepolia                          Reactive Lasna                       Unichain Sepolia
 ┌──────────────┐                     ┌──────────────────┐                  ┌──────────────┐
 │ FloatSpoke   │  Opened(order) ───► │ FloatHub         │                  │ FloatSpoke   │
 │  escrow      │                     │ (reactive        │ ◄─── Filled ─────│  solver pays │
 │  payouts     │ ◄── payout(...) ─── │  contract)       │                  │  the user    │
 │  check()     │     callback        │  one ledger      │ ── payout(...) ─►│  payouts     │
 └──────────────┘                     │  across chains   │    callback      │  check()     │
                                      │  Cron10 ticks:   │                  └──────────────┘
                                      │  checks, refunds,│
                                      │  re-sends        │
                                      └──────────────────┘
```

**1. A user opens an order.** On Base Sepolia they lock 100 fUSD and ask for 99.95 on Unichain
(`FloatSpoke.open` [[C2]](docs/REFERENCES.md#c2)). The order id is the hash of the whole order, so every contract derives the same id [[C1]](docs/REFERENCES.md#c1).

**2. A solver fills it.** On Unichain the solver pays the user 99.95 from its own balance
(`FloatSpoke.fill` [[C3]](docs/REFERENCES.md#c3)) and names the chain it wants to be repaid on, usually Unichain, where it just spent.

**3. The hub repays the solver, in the same Reactive pass.** `FloatHub.react()` [[C6]](docs/REFERENCES.md#c6) sees the `Filled`
log, and for an INSTANT order immediately sends a `payout` callback [[C7]](docs/REFERENCES.md#c7) [[C4]](docs/REFERENCES.md#c4):
- **on the chosen chain** if that chain's spoke holds enough escrow from orders going the other way (netting),
- otherwise the remainder from the other chain [[C8]](docs/REFERENCES.md#c8). The solver gets its 100 back either way: 2 s later, median, live [[M4]](docs/REFERENCES.md#m4).

**4. Every fast repayment is checked again (confirm or claw back).** After each chain's safe
delay (measured: Base ~57 s, Unichain ~11 min; the hub waits 90 s and 720 s, [run](docs/runs/chains-2026-12-02.json)), a Cron tick sends `check()` callbacks to both
spokes [[C12]](docs/REFERENCES.md#c12). Each spoke reads its *current* state: does the deposit still exist? does the fill? [[C5]](docs/REFERENCES.md#c5)
- Both exist: the order is final.
- The fill vanished (a reorg): the **user is made whole first**, from the pool, and the solver owes
  the amount, taken from its next repayments. A solver in debt is not repaid instantly until it's clear.
- The deposit vanished: the ledger is corrected; a solver that was repaid owes it back [[C10]](docs/REFERENCES.md#c10).
- Decisions that send money are queued and worked off under a gas budget, so no reactive transaction
  passes Reactive's 900,000-gas cap [[R9]](docs/REFERENCES.md#r9) [[C9]](docs/REFERENCES.md#c9).

**5. Unfilled orders refund themselves.** After the deadline plus a grace period, the hub checks the
deposit still exists, then refunds the user [[C11]](docs/REFERENCES.md#c11). Spokes refuse fills after the deadline [[C3]](docs/REFERENCES.md#c3), so a
refund can never race a fill.

**Modes.** Each order picks INSTANT (repaid on fill, covered by the reserve while it's checked) or
SAFE (repaid only after the check passes) [[C7]](docs/REFERENCES.md#c7). This is the `estimatedDelaySeconds` idea from
ERC-7683 [[R6]](docs/REFERENCES.md#r6), enforced on-chain.

## Why it needs Reactive Omni

The loop has three hops: fill on the destination, `react()` on Reactive, payout on the repay chain.
On Reactive's previous version the middle hop waited for a ~7-second block that was not instantly
final [[R7]](docs/REFERENCES.md#r7), so every repayment carried that wait plus Reactive's own reorg risk. Omni runs ~1-second
blocks with instant finality ("No reorgs on Reactive Network" [[R7]](docs/REFERENCES.md#r7)), so the middle hop is now the
fastest and safest part, and the only finality question left is the one Float checks: did Base or
Unichain keep the deposit and the fill? Measured live: fill → repaid 2 s median, 3 s p95 [[M4]](docs/REFERENCES.md#m4).

Without Reactive, the same design needs an optimistic oracle with a challenge window (Across: ~90
minutes [[R1]](docs/REFERENCES.md#r1)) or an off-chain messaging network plus a relayer bot [[R4]](docs/REFERENCES.md#r4). With it, the settlement layer is
one contract [[C6]](docs/REFERENCES.md#c6).

## What Float trusts, and the risks it handles

| Risk | Who would lose | What Float does | Proof |
|---|---|---|---|
| The fill vanishes in a reorg after the solver was repaid | The user | Check after the safe delay; user made whole first; solver owes it back [[C10]](docs/REFERENCES.md#c10) | [finality tests: the fill vanishes after an INSTANT repayment](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/finality.test.js#L23) |
| The deposit vanishes after a solver delivered | The solver (its stated origin risk, as in ERC-7683 [[R6]](docs/REFERENCES.md#r6)) | Ledger corrected; a repaid solver owes it back [[C10]](docs/REFERENCES.md#c10) | [the deposit vanishes (phantom escrow)](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/finality.test.js#L100) |
| An expired order's deposit vanished | The pool | Escrow check before any refund [[C11]](docs/REFERENCES.md#c11) | [regression tests: refunds are checked too](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/finality.test.js#L142) |
| Refund races a late fill | The pool | Fills refused after deadline [[C3]](docs/REFERENCES.md#c3); refund after deadline + grace + check [[C11]](docs/REFERENCES.md#c11); a late-delivered fill is still paid [[C7]](docs/REFERENCES.md#c7) | [deadline edge test](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/spoke.test.js#L89), [late fill test](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/hub.test.js#L324) |
| A payout callback fails or the spoke is short | The solver (delayed only) | Payout ids are idempotent [[C4]](docs/REFERENCES.md#c4); the hub re-sends until it sees `Paid` [[C12]](docs/REFERENCES.md#c12) | [payout delivery tests](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/hub.test.js#L359) |
| The reserve runs out | Users (delayed) | Shortfall queued, never dropped, paid as liquidity returns [[C12]](docs/REFERENCES.md#c12) | [when the reserve runs out](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/finality.test.js#L179) |
| Someone fakes a callback | Everyone | `onlyServiceProvider` + `onlyCallbackSender(hub)` on every callback [[R8]](docs/REFERENCES.md#r8) [[C4]](docs/REFERENCES.md#c4) [[C5]](docs/REFERENCES.md#c5) | [direct call rejected](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/spoke.test.js#L106), [wrong reactive contract rejected](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/spoke.test.js#L110) |
| Someone fakes a log | Everyone | `react()` is `onlySystem`; logs accepted only from registered spokes on their own chain [[C6]](docs/REFERENCES.md#c6) | [only the system contract](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/hub.test.js#L46), [ignores what it should not trust](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/hub.test.js#L91) |

**What Float trusts:** Reactive Network to deliver logs and callbacks (the same trust every reactive
contract makes [[R8]](docs/REFERENCES.md#r8)), and that a deposit or fill still present after its chain's safe delay [[M5]](docs/REFERENCES.md#m5) is final.
**Limit:** a solver that walks away with an unpaid debt costs the reserve, not the user [[C10]](docs/REFERENCES.md#c10), and only up to
the reserve's size; beyond it, users are paid late, not never [[C12]](docs/REFERENCES.md#c12) ([test](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/finality.test.js#L179)).

## What is live, and what is not

- **Live on testnet:** the hub, both spokes, the solver bot and 19 replayed orders: deposits, fills, reactive repayments, netting and finality checks, all with transaction links in [Live on testnet](#live-on-testnet).
- **Real data:** the market numbers and the replayed order flow come from Across's public API [[M1]](docs/REFERENCES.md#m1) [[M7]](docs/REFERENCES.md#m7),
  saved unmodified in [`docs/runs/across-2026-12-02/`](docs/runs/across-2026-12-02/).
- **Simulated:** reorgs (Base and Unichain testnets don't reorg on request), in tests and the local
  demo, using `evm_snapshot`/`evm_revert` ([`fillThenReorg`](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/helpers/fixture.js#L74)). The "90-minute" comparison
  lane is a model of Across's published repayment cycle [[R1]](docs/REFERENCES.md#r1), not a live Across solver.
- **Not built:** real USDC (testnets use fUSD, a mintable 6-decimal test token, [`FloatUSD.sol`](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/contracts/FloatUSD.sol)), a
  solver auction or pricing, more than two chains (the hub keeps a list of chains [[C13]](docs/REFERENCES.md#c13); only two are deployed [[M8]](docs/REFERENCES.md#m8)).
- **Known limits:** every reactive transaction must fit Reactive's 900,000-gas cap [[R9]](docs/REFERENCES.md#r9), and the tests
  enforce it ([gas tests](https://github.com/tomcode1000/float-reactive/blob/8c1bc2646d44d2725c19319d37fb6c9f1ec27479/test/gas.test.js#L17)). So the hub checks up to 24 orders per Cron tick, in answers
  of 8 [[C12]](docs/REFERENCES.md#c12), and works off payment decisions with a gas budget [[C9]](docs/REFERENCES.md#c9): whatever doesn't fit waits for the
  next transaction (worst case measured: 728,865 gas, [TESTS.md](docs/TESTS.md)). Cron100 ticks about every
  2 minutes and Cron10 about every 10 seconds [[R8]](docs/REFERENCES.md#r8), so sustained checking is ~12 orders a minute on
  Cron100 (used on testnet to save lREACT) or ~2.4 a second on Cron10. Repayment itself never waits for
  a tick [[C7]](docs/REFERENCES.md#c7).

### Live on testnet

Deployed 2026-12-02. Every number below is in [`docs/runs/latency-2026-12-02.json`](docs/runs/latency-2026-12-02.json), with a transaction link for every step of every order.

| Contract | Chain | Address |
|---|---|---|
| `FloatHub` (reactive contract) | Reactive Lasna | [`0x0a28c3be81550177BE5e9cE5Bcbd57727755165c`](https://lasna.reactscan.net/address/0x0a28c3be81550177BE5e9cE5Bcbd57727755165c) |
| `FloatSpoke` | Base Sepolia | [`0x67CEe58A65aB9Ce1540A241C4fDC5184d19322Cf`](https://sepolia.basescan.org/address/0x67CEe58A65aB9Ce1540A241C4fDC5184d19322Cf) |
| `FloatSpoke` | Unichain Sepolia | [`0x86C80E82102BA846aBd10fCc05C090920b9a734E`](https://sepolia.uniscan.xyz/address/0x86C80E82102BA846aBd10fCc05C090920b9a734E) |
| fUSD test token | Base Sepolia / Unichain Sepolia | `0x86C80E82102BA846aBd10fCc05C090920b9a734E` / `0x0a28c3be81550177BE5e9cE5Bcbd57727755165c` [[M8]](docs/REFERENCES.md#m8) |

**One full loop, with netting** [[M4]](docs/REFERENCES.md#m4) [[M7]](docs/REFERENCES.md#m7) (a real Across order replayed at 1/100 size; the solver spent on Unichain and was repaid on Unichain, from escrow of an order going the other way):

| Step | Chain | Transaction |
|---|---|---|
| 1. User locks fUSD (`Opened`) | Base Sepolia | [`0x1e4cb233…`](https://sepolia.basescan.org/tx/0x1e4cb233c01f6413100b6a4e8d6411c6909bb7fa71f2fa0d510c63e86bd68474) |
| 2. Solver pays the user (`Filled`, repay on Unichain) | Unichain Sepolia | [`0x7e95d588…`](https://sepolia.uniscan.xyz/tx/0x7e95d588dfb94e27547a7160f93c6547fd9ea8affc56bfd0389f2133120be98c) |
| 3. `react()` decides and requests the payout callback | Reactive Lasna | [`0x090ce983…`](https://lasna.reactscan.net/tx/0x090ce9833acc075cc6abcc281201558db528c137055704beb0d5bcaa240bf179) |
| 4. Callback pays the solver (`Paid`), 2 s after step 2 | Unichain Sepolia | [`0xd9453f4f…`](https://sepolia.uniscan.xyz/tx/0xd9453f4f8249d0fea7e51f1039f307984baf0e2cb65f368867d42bdf8737914e) |
| 5. Cron tick sends finality checks to both chains | Reactive Lasna | [`0x374713d2…`](https://lasna.reactscan.net/tx/0x374713d25a4ecd6bd31ee60bb883361415ccee2f567425a5c376a1eaf9e88d47) |
| 6. Both answers in: order final (`OrderFinal`) | Reactive Lasna | [`0x4968867e…`](https://lasna.reactscan.net/tx/0x4968867e3079980faaaccdcf335e2500b27fb470e83a988ed071eb5fe0eb6e63) |

Receipts for steps 5 and 6, read back from Lasna: [`docs/runs/replay-checks-2026-12-02.json`](docs/runs/replay-checks-2026-12-02.json).

**Measured over 19 live orders** [[M4]](docs/REFERENCES.md#m4) (real Across orders touching Base, both directions, 1/100 size; `npm run latency`):

| | Median | p95 | Max |
|---|---|---|---|
| **Fill → solver repaid** (destination fill block → `Paid` block) | **2 s** | **3 s** | 3 s |
| Reactive → paid (Lasna reaction → `Paid` block) | 3 s | 3 s | 3 s |

- **Repaid on the chain the solver asked for: 79%** of orders (the rest split across both chains, as designed).
- **Finality:** all 19 checked on both chains by Cron ticks and confirmed final; no reorgs occurred (testnets were calm; reorg handling is proven in the tests and the eval). **Correction:** these 19 checks ran 480 s after the fill, which we then believed was past Unichain's safe head. A later, properly sampled measurement ([run](docs/runs/chains-2026-12-02.json)) showed Unichain Sepolia's safe head lags ~652 s (max 661 s), so those Unichain checks read state that was not yet safe. The live hub now waits 90 s (Base, [tx](https://lasna.reactscan.net/tx/0x7ddf9dcd503b313f571216ed694d05d539676ff4f8ff840a114204bb212300cc)) and 720 s (Unichain, [tx](https://lasna.reactscan.net/tx/0x31baa1224547f82d72d1896eafd00334afa65436dc3b9a1272404b5330fc4490)); later orders are checked after the safe head.
- **Cost:** about 0.08 lREACT of reactive transactions per order, plus ~0.02 per Cron100 tick [[M10]](docs/REFERENCES.md#m10) [[R9]](docs/REFERENCES.md#r9) [[M5]](docs/REFERENCES.md#m5).
- **Clock note:** each chain keeps its own clock and Lasna's runs about a second behind the L2s, so the per-leg split can read 0 or -1 s; the fill → repaid number compares two L2 clocks and is the reliable one. Deposit → fill times (median 11 s) are our single-threaded demo solver, not Float.
- The first-ever loop is kept separately: [`2026-12-02-first-live-loop.json`](docs/runs/2026-12-02-first-live-loop.json).

**Benchmark** [[M13]](docs/REFERENCES.md#m13): 59 more real Across orders on 2026-12-03, measured two ways:

| | Median | p95 | Max |
|---|---|---|---|
| On-chain: fill block → repayment block | **1 s** | 3 s | 3 s |
| Wall clock: fill submitted → repayment seen | **3.6 s** | 7.5 s | 8.3 s |

95% repaid on the chain the solver asked for. The wall-clock figure adds the fill's own confirmation and public-RPC polling
(every 400 ms); it is what a solver actually waits. All 59 confirmed final by live checks sent after each chain's measured safe delay; no reorgs occurred. **85 live orders in all, every one final, 2 s median and 3 s worst on-chain.**

**ERC-7683 upgrade** [[M8]](docs/REFERENCES.md#m8): new spokes with `fill(order, repayChain, repayTo)` and a `FloatResolver` on each chain, on the same hub
(the first spokes are kept on record under `previous` in [`deployments/testnet.json`](deployments/testnet.json)):

| Contract | Chain | Address |
|---|---|---|
| `FloatSpoke` v2 | Base Sepolia | [`0x416839926F29bFe16cbc9AABe0aD0d9136Ca6319`](https://sepolia.basescan.org/address/0x416839926F29bFe16cbc9AABe0aD0d9136Ca6319) |
| `FloatSpoke` v2 | Unichain Sepolia | [`0x16def9e2332F8CB7d846825b998D8df9cb57b3d2`](https://sepolia.uniscan.xyz/address/0x16def9e2332F8CB7d846825b998D8df9cb57b3d2) |
| `FloatResolver` | Base Sepolia | [`0xe44d509A07c6b7da95dB486616ecC342E5c686ca`](https://sepolia.basescan.org/address/0xe44d509A07c6b7da95dB486616ecC342E5c686ca) |
| `FloatResolver` | Unichain Sepolia | [`0x416839926F29bFe16cbc9AABe0aD0d9136Ca6319`](https://sepolia.uniscan.xyz/address/0x416839926F29bFe16cbc9AABe0aD0d9136Ca6319) |

7 more real Across orders were filled by the **generic ERC-7683 executor**, which only follows the resolver's output
[[C15]](docs/REFERENCES.md#c15): all 7 repaid to the solver's chosen PaymentRecipient (a different address from the filling account),
fill → repaid **2 s median, 3 s max**, and all 7 confirmed final by checks sent after the measured safe delay [[M11]](docs/REFERENCES.md#m11) [[M5]](docs/REFERENCES.md#m5). Details and the honest split of where payment landed: [docs/ERC7683.md](docs/ERC7683.md).

## Run it yourself

### 1. Install and test (no wallet needed)

```bash
git clone --recurse-submodules https://github.com/tomcode1000/float-reactive.git
cd float-reactive
npm install
npm test                 # 97 tests
npm run coverage         # coverage report in coverage/; node scripts/coverage-summary.js saves the summary
npm run demo             # the whole system, locally, on real Across order flow
npm run eval:capital     # market numbers and the bankroll replay -> docs/runs/eval-capital.json
npm run eval:finality    # 50 random runs with reorgs -> docs/runs/eval-finality.json
```

Requirements: Node.js 20+ and git. Already cloned without submodules? `git submodule update --init`.

### 2. Deploy to the testnets

Create `.env` (git-ignored) with three **test-only** keys:

```
DEPLOYER_KEY=0x...
SOLVER_KEY=0x...
USER_KEY=0x...
```

Fund the deployer with Base Sepolia ETH and Unichain Sepolia ETH (any public faucet), then:

```bash
npm run compile
node scripts/fund-wallets.js --react-eth 0.1 --solver-usd 0 --user-usd 0   # swaps 0.1 Base Sepolia ETH for 10 lREACT via Reactive's faucet
npm run deploy:testnet           # hub on Lasna, token + spoke on each chain, addSpoke x2 (resumable)
node scripts/fund-wallets.js     # gas, fUSD and approvals for the solver and user wallets
node scripts/hub.js cron 100     # tick every ~2 min (ticks bill every time; `cron off` when idle)
node scripts/hub.js status       # ledger, queues, balances
```

### 3. Send orders (replay real Across flow)

```bash
node scripts/send-orders.js --scale 100 --speed 10 --limit 300
```

Each testnet order records the real Across deposit it copies in `docs/runs/orders-<date>.jsonl`.

### 4. Run a solver

```bash
node scripts/solver.js           # fills from its own balance, asks to be repaid on the chain it spent on
```

Anyone can run one: mint fUSD on both chains (`FloatUSD.mint`, up to 10,000 per call), approve each
spoke, set `SOLVER_KEY`, start the bot.

### 5. Measure the loop

```bash
npm run latency                  # -> docs/runs/latency-<date>.json (every order, tx links) and latency-summary.json
```

## Tests

97 tests across six files, run on every push ([summary](docs/assets/test-summary.json)):

| File | Tests | What it proves |
|---|---|---|
| [`test/spoke.test.js`](test/spoke.test.js) | 23 | Deposits and their validation, fills, the deadline edge (fill at the deadline yes, a second later no), tampered orders, callback authentication, idempotent payouts, short balances, finality checks |
| [`test/hub.test.js`](test/hub.test.js) | 34 | Subscriptions and access control, untrusted logs dropped, the loop in one pass, fill-before-deposit ordering, netting on the chosen chain, split payouts, SAFE mode, batched checks, automatic refunds, late fills, payout re-sends |
| [`test/finality.test.js`](test/finality.test.js) | 15 | Real reorgs: vanished fill after instant repayment (user made whole, solver debt, reserve, debt cleared), SAFE mode, phantom deposits, refund checks (the fuzz-found bug), reserve running out |
| [`test/erc7683.test.js`](test/erc7683.test.js) | 16 | ERC-7930 example matched byte for byte; the resolved step, variable, payment and assumptions; call data identical to a hand-written fill; a full fill by the generic executor paid to a different PaymentRecipient; refusal on unwhitelisted or failing assumptions; aborts on RevertPolicy and TimingBounds; `fill(..., repayTo)` |
| [`test/gas.test.js`](test/gas.test.js) | 3 | Every `react()` fits Reactive's 900,000-gas cap: the busiest tick, a batch of 16 SAFE confirmations (queued decisions all still land), and a random run. The simulator enforces the real limit on every call |
| [`test/invariants.test.js`](test/invariants.test.js) | 6 | Random traffic with reorgs: users lose nothing, every ledger equals its spoke's real balance, nothing unplaced, nothing repaid twice |

The local Reactive simulator ([`test/helpers/reactive.js`](test/helpers/reactive.js)) etches a mock
system contract at Omni's `0x8888…8888`, delivers spoke logs to `react()` as the network would, runs
callbacks through a mock proxy that injects the sender like the real one, and fires Cron ticks. It is
modelled on [reactive-test-lib](https://github.com/Reactive-Network/reactive-test-lib), updated for
Omni's `requestCallbackV_1_0`.

## Layout

| Path | What |
|---|---|
| `contracts/FloatHub.sol` | The reactive contract on Lasna: ledger, netting, repayments, checks, claw-back, refunds, Cron |
| `contracts/FloatSpoke.sol` | One per chain: escrow, fills, payouts and checks (callback contract) |
| `contracts/FloatTypes.sol` | Order format and id |
| `contracts/erc7683/` | `FloatResolver` (ERC-7683 resolver) and the standard's interfaces |
| `contracts/FloatUSD.sol` | Mintable 6-decimal test token |
| `contracts/test/` | Mock system contract and callback proxy for local tests |
| `lib/reactive-lib-omni/` | Reactive's Omni library (submodule) |
| `scripts/deploy-testnet.js`, `fund-wallets.js`, `hub.js` | Deploy, fund, operate |
| `scripts/solver.js`, `send-orders.js` | Open solver bot; replay of real Across flow |
| `scripts/lib/erc7683.js`, `float-assumptions.js`, `solver-7683.js` | Generic ERC-7683 executor, Float's assumption whitelist, the live ERC-7683 solver |
| `scripts/check-docs.js`, `pin-refs.js`, `test-docs.js`, `measure-chains.js` | Reference checker, permalink re-pinning, generated test list, chain measurements |
| `scripts/measure-latency.js` | Full-loop latency from on-chain records |
| `scripts/eval-capital.js`, `eval-finality.js` | The two evals |
| `scripts/demo-local.js` | `npm run demo` |
| `test/` | All tests and the local Reactive simulator |
| `docs/EVAL.md`, `docs/runs/` | Eval write-up and every saved run |
| `docs/VIDEO-SCRIPT.md`, `docs/REFERENCES.md`, `docs/ERC7683.md`, `docs/TESTS.md` | Demo script, sources, ERC-7683 integration, every test |

Demo film music: "Ambient Corporate" by WinnieTheMoog (CC BY 4.0); sound effects from Pixabay ([video/CREDITS.md](video/CREDITS.md)).

Not affiliated with Reactive Network, Across, Uniswap, Base or Circle. MIT licensed.
