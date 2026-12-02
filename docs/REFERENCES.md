# References

Every outside fact in the README and EVAL, with its source.

| Fact | Source |
|---|---|
| Across relayers are repaid roughly every 1.5 hours (bundle liveness ~60-120 min) | Across docs, [How Across works: speed](https://docs.across.to/user-docs/how-across-works/speed); Across forum, [Reduce root bundle liveness to 60 minutes](https://forum.across.to/t/reduce-root-bundle-liveness-to-60-minutes/1876) |
| On Across one agent often wins most orders over $500, and over 97% of volume above $25,000; competing needs substantial capital and inventory rebalancing tools | LI.FI, [The untold trade-offs in intent-based bridges](https://li.fi/knowledge-hub/the-untold-trade-offs-in-intent-based-bridges) |
| Optimistic settlement ties relayer capital up for hours and concentrates participation among well-capitalised relayers | Eco, [Across protocol solver architecture deep dive](https://eco.com/support/en/articles/14799839-across-protocol-solver-architecture-deep-dive) |
| deBridge DLN: fulfillment typically 10-60 s, usually under 2 minutes end to end; solvers unlock source funds via deBridge messaging | deBridge docs, [Execution model](https://docs.debridge.com/home/architecture/execution-model) |
| Everclear nets solver flows in 30-minute epochs | Everclear, [Mainnet beta is live](https://everclear.org/blog/everclears-mainnet-beta-is-live); [Protocol mechanics](https://docs.everclear.org/developers/protocol-mechanics) |
| ERC-7683 standardises cross-chain intent orders; it does not specify how the origin learns of a fill | [ERC-7683](https://eips.ethereum.org/EIPS/eip-7683); Reactive Network blog, [Intents, Solvers, and Borrowed Certainty](https://blog.reactive.network/intents-solvers-and-borrowed-certainty/) (2026-09-03) |
| Reactive Omni: CometBFT, ~1 s blocks, instant finality, no reorgs on Reactive; RVM removed | Reactive docs, [Getting started](https://dev.reactive.network/); blog, [Reactive Omni Buildathon](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/) |
| Reactive contract API: `AbstractReactive`, `SYSTEM.subscribe`, `requestCallbackV_1_0`, Cron topics, callback auth | Reactive docs, [Reactive contracts](https://dev.reactive.network/reactive-contracts), [Callback contracts](https://dev.reactive.network/callback-contracts); [reactive-lib-omni](https://github.com/Reactive-Network/reactive-lib-omni) |
| Callback proxies: Base Sepolia `0x476F44b11F5C942c58f4c8E3d0300E5710743585`, Unichain Sepolia `0x775c9B990ADe401060B78D0e98684eEf8d2466C1` | Reactive docs, [Origins and destinations](https://dev.reactive.network/origins-and-destinations) |
| Lasna faucet: send Base Sepolia ETH to `0x2afaFD298b23b62760711756088F75B7409f5967`, 1 ETH -> 100 lREACT | Reactive docs, [Reactive mainnet / Lasna testnet](https://dev.reactive.network/reactive-mainnet) |
| Safe-head lag: Base Sepolia ~30 s, Unichain Sepolia ~7 min; finalized ~21 / ~27 min | Measured 2026-12-02 via `eth_getBlockByNumber("safe" / "finalized")` on the public RPCs (single sample) |
| Order flow, relayer shares, fill latency | Across public API `app.across.to/api/deposits?status=filled`, saved in [`runs/across-2026-12-02/`](runs/across-2026-12-02/) |
