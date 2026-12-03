# Security review

What was checked, what was found, and what we decided. Citations: **R** outside source, **M** saved
measurement, **C** code, all in [REFERENCES.md](REFERENCES.md). This is our own review, not a third-party audit.

## 1. Static analysis (Slither 0.11.6)

`python -m slither . --filter-paths "node_modules|lib/|contracts/test" --exclude-dependencies`, run 2026-12-03 over
`contracts/` (test mocks and the Reactive library excluded). Raw output: [`runs/slither-2026-12-03.json`](runs/slither-2026-12-03.json).
CI runs it on every push and fails on any high-severity finding.

**60 results: 0 high, 15 medium, 25 low, 18 informational, 2 optimisation.** Every one triaged:

| Detector | Impact | Count | Where | Decision |
|---|---|---|---|---|
| `reentrancy-no-eth` | Medium | 9 | FloatHub: `react`, `_tick`, `_distribute`, `_drainDecisions`, `_sendDueChecks`, `_retryOwed`, `_resendStuckPayouts`, `setCron` | **False positive.** The only external call is to Reactive's system contract at the fixed address `0x8888…8888` (`subscribe`, `unsubscribe`, `requestCallbackV_1_0`) [[R8]](REFERENCES.md#r8). It records the request and cannot call back into the hub; the callback runs later in a separate transaction on another chain. `react()` itself only accepts calls from that contract [[C6]](REFERENCES.md#c6). |
| `reentrancy-benign`, `reentrancy-events` | Low | 13 | FloatHub, same calls | Same reason. |
| `uninitialized-local` | Medium | 5 | counters `n`, `ne`, `nf`, `debtAdded`, `len` | **Intended.** Solidity zero-initialises locals; each is a counter or accumulator meant to start at 0. |
| `incorrect-equality` | Medium | 1 | `debt[solver] == 0` in `_applyFill` | **Intended.** A solver is repaid instantly only when it owes exactly nothing [[C7]](REFERENCES.md#c7). `debt` is internal accounting that no outside party can nudge. |
| `timestamp` | Low | 7 | deadlines, grace, check delays, re-sends | **Intended.** Timers are in seconds, as the buildathon requires for Base Sepolia's 200 ms blocks [[R12]](REFERENCES.md#r12). Being off by a few seconds of validator drift is harmless next to delays of 60 s to 12 min. |
| `calls-loop` | Low | 3 | `addSpoke`, `_sendCheckChunks`, `_sendPayout` | **Bounded.** 5 subscriptions per spoke; checks in chunks of 8; every money loop stops at a gas budget [[C9]](REFERENCES.md#c9), and every `react()` is tested under Reactive's 900,000-gas cap [[R9]](REFERENCES.md#r9). |
| `events-maths` | Low | 2 | `setTimers`, `setDelays` | **Acknowledged.** Owner-only settings without events. Kept as deployed so the source-verified bytecode [[M12]](REFERENCES.md#m12) matches this repo; add events before mainnet. |
| `cyclomatic-complexity` | Info | 1 | `_sendDueChecks` | Acknowledged; covered by batching and gas tests. |
| `naming-convention` | Info | 17 | ERC-7683 interface names (`IStep.Call`, `IPayment.ERC20`…), constants | Names come from the standard [[R6]](REFERENCES.md#r6); left as written there. |
| `immutable-states` | Optimisation | 2 | `owner` in FloatHub, FloatResolver | Acknowledged; small gas saving, not a risk. |

**FloatSpoke, the contract that holds and moves tokens, has no reentrancy finding:** it writes state before every
transfer (`escrowed` before `transferFrom`, `filledBy` before the fill transfer, `paid` before the payout)
[[C2]](REFERENCES.md#c2) [[C3]](REFERENCES.md#c3) [[C4]](REFERENCES.md#c4).

## 2. Manual review

| Area | What could go wrong | What prevents it | Proof |
|---|---|---|---|
| Fake callbacks | Anyone calls `payout` or `check` directly, or another reactive contract drives them | `onlyServiceProvider` and `onlyCallbackSender(hub)` on every callback [[C4]](REFERENCES.md#c4) [[C5]](REFERENCES.md#c5) | spoke callback tests in [TESTS.md](TESTS.md) |
| Fake logs | A caller hands the hub a made-up log | `react()` is `onlySystem`; logs accepted only from the registered spoke of their own chain [[C6]](REFERENCES.md#c6) | "ignores what it should not trust" tests |
| Paying twice | A re-sent payout or duplicate delivery pays again | Payout ids are idempotent on the spoke; duplicate logs ignored; one repayment per order | invariant "no order repaid twice", 50 random runs [[M3]](REFERENCES.md#m3) |
| Refund racing a fill | Both the user and the solver get the money | Fills refused after the deadline [[C3]](REFERENCES.md#c3); refunds only after deadline + grace + an escrow check [[C11]](REFERENCES.md#c11) | deadline edge test; refund tests |
| Reorgs | A repaid fill or a counted deposit disappears | Confirm or claw back after each chain's measured safe delay [[C10]](REFERENCES.md#c10) [[M5]](REFERENCES.md#m5) | finality tests; 175 injected reorgs, $0 user loss [[M3]](REFERENCES.md#m3) |
| Gas cap | A busy `react()` exceeds 900,000 gas and never runs | Decisions queued and drained under a gas budget; checks chunked [[C9]](REFERENCES.md#c9) | gas tests, enforced on every simulated call |
| Stuck money | A payout fails or the reserve is empty | Re-sent until `Paid` is seen; shortfalls queued, never dropped [[C12]](REFERENCES.md#c12) | payout re-send and shortfall tests |
| Accounting drift | Ledger and real balances diverge | Invariant: each chain's ledger equals its spoke's balance minus payouts in flight | invariant tests; the fuzz test found and fixed one such bug ([`c0a80a8`](https://github.com/tomcode1000/float-reactive/commit/c0a80a8)) |

## 3. Known risks and trust assumptions (not fixed, stated)

- **The hub owner is trusted.** `addSpoke` can re-point a chain to a different spoke address, and the hub pays
  whatever its registered spokes report. On testnet the owner is our deployer key. Before mainnet: renounce
  ownership after setup, or put `addSpoke` and the timers behind a timelock.
- **The resolver owner is trusted** in the same way (`setChain`). A solver's whitelist checks the origin escrow
  on-chain, which limits what a bad configuration could make a solver do [[C15]](REFERENCES.md#c15).
- **Reactive Network** delivers logs and callbacks, like every reactive contract [[R8]](REFERENCES.md#r8).
- **The reserve** limits how much a solver that walks away owing money can cost; beyond it users are paid late,
  not never [[C12]](REFERENCES.md#c12).
- **fUSD is a test token** anyone can mint. Real USDC would replace it.
- **Amounts** are assumed far below 2^255 when stored as signed ledger values; real token supplies are.
