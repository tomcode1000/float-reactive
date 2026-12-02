// Float dashboard. All data comes from web/data/*.json, generated from docs/runs by
// scripts/build-site-data.js. The race replays real Across orders with the same logic as
// scripts/eval-capital.js, so its final numbers match docs/EVAL.md.
(async function () {
  const get = async (f) => {
    try {
      const r = await fetch(`data/${f}`, { cache: "no-store" });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  const [flow, capital, finality, latency, latencyRows, deployments, tests] = await Promise.all([
    get("flow.json"), get("capital.json"), get("finality.json"), get("latency-summary.json"),
    get("latency-orders.json"), get("deployments.json"), get("tests.json"),
  ]);
  const $ = (s, el = document) => el.querySelector(s);
  const money = (x) => "$" + Math.round(x).toLocaleString("en-US");
  const pct = (x) => (x * 100).toFixed(0) + "%";

  // ---------------------------------------------------------------- concentration
  if (capital) {
    const c = capital.concentration;
    $("#val-top").textContent = pct(c.topRelayerShare);
    $("#val-top3").textContent = pct(c.top3Share);
    requestAnimationFrame(() => {
      $("#bar-top").style.width = pct(c.topRelayerShare);
      $("#bar-top3").style.width = pct(c.top3Share);
    });
    $("#conc-src").textContent = `${c.relayers} solvers · ${capital.pricedOrders} real orders · 2026-12-02`;
  }

  // ---------------------------------------------------------------- race
  const orders = flow ? flow.orders.map(([t, usd]) => ({ t, usd })) : [];
  $("#race-n").textContent = orders.length;
  const floatDelay = latency && latency.fillToRepaySeconds ? latency.fillToRepaySeconds.median : 3;
  $("#float-tag").textContent = latency && latency.fillToRepaySeconds ? `${floatDelay} s, measured on testnet` : "3 s target";
  const SLOW = 5400;
  const SPEED = 50; // seconds of real flow per wall-clock second
  const startClock = flow ? Date.parse(flow.from) : 0;
  let bankroll = 1000;

  function makeLane(el, delay) {
    return { el, delay, bal: 0, pending: [], served: 0, volume: 0, i: 0, ticks: [] };
  }
  const lanes = [makeLane($("#lane-slow"), SLOW), makeLane($("#lane-fast"), floatDelay)];

  function reset() {
    for (const L of lanes) {
      Object.assign(L, { bal: bankroll, pending: [], served: 0, volume: 0, i: 0, ticks: [] });
      render(L, 0);
    }
    $("#clock").textContent = clockText(0);
  }
  function clockText(t) {
    return new Date(startClock + t * 1000).toISOString().slice(11, 19) + " UTC";
  }
  function fmtWait(s) {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
  }

  function step(L, now) {
    while (L.i < orders.length && orders[L.i].t <= now) {
      const o = orders[L.i++];
      while (L.pending.length && L.pending[0].at <= o.t) L.bal += L.pending.shift().amt;
      if (o.usd > bankroll) continue; // too big for this bankroll under any rule
      if (L.bal >= o.usd) {
        L.bal -= o.usd;
        L.pending.push({ at: o.t + L.delay, amt: o.usd });
        L.pending.sort((a, b) => a.at - b.at);
        L.served++;
        L.volume += o.usd;
        L.ticks.unshift({ ok: true, usd: o.usd });
      } else {
        L.ticks.unshift({ ok: false, usd: o.usd });
      }
      if (L.ticks.length > 8) L.ticks.length = 8;
    }
    while (L.pending.length && L.pending[0].at <= now) L.bal += L.pending.shift().amt;
  }

  function render(L, now) {
    const q = (k) => L.el.querySelector(`[data-k="${k}"]`);
    q("orders").textContent = L.served.toLocaleString("en-US");
    q("volume").textContent = money(L.volume);
    q("free").style.width = Math.max(0, Math.min(100, (L.bal / bankroll) * 100)) + "%";
    q("balance").textContent = `${money(L.bal)} free`;
    let status = "Ready";
    if (now > 0) {
      if (L.bal < 1 && L.pending.length) status = `Out of money · next repayment in ${fmtWait(L.pending[0].at - now)}`;
      else if (L.pending.length) status = `Serving · ${money(bankroll - L.bal)} waiting to be repaid`;
      else status = "Serving";
    }
    q("status").textContent = status;
    q("ticker").innerHTML = L.ticks
      .map((t) => `<li class="${t.ok ? "" : "miss"}"><span>${t.ok ? '<span class="ok">✓</span> served' : "× missed, no money"}</span><span>${money(t.usd)}</span></li>`)
      .join("");
  }

  let raf = null;
  function run() {
    cancelAnimationFrame(raf);
    reset();
    const end = orders.length ? orders[orders.length - 1].t + 1 : 0;
    const t0 = performance.now();
    $("#play").disabled = true;
    $("#play").textContent = "Racing…";
    const frame = (ts) => {
      const now = Math.min(end, ((ts - t0) / 1000) * SPEED);
      for (const L of lanes) {
        step(L, now);
        render(L, now);
      }
      $("#clock").textContent = clockText(now);
      if (now < end) raf = requestAnimationFrame(frame);
      else {
        $("#play").disabled = false;
        $("#play").textContent = "Run again";
      }
    };
    raf = requestAnimationFrame(frame);
  }
  $("#play").addEventListener("click", run);
  document.querySelectorAll("[data-bankroll]").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("[data-bankroll]").forEach((x) => x.classList.toggle("on", x === b));
      bankroll = Number(b.dataset.bankroll);
      cancelAnimationFrame(raf);
      $("#play").disabled = false;
      $("#play").textContent = "Start race";
      reset();
    })
  );
  reset();
  if (new URLSearchParams(location.search).has("autoplay")) run();

  // ---------------------------------------------------------------- live loop
  const stat = (k, l) => `<div class="stat"><span class="k">${k}</span><span class="l">${l}</span></div>`;
  if (latency && latency.fillToRepaySeconds) {
    const s = latency.fillToRepaySeconds;
    $("#latency-stats").innerHTML =
      stat(`${s.median} s`, `median fill → repaid, ${latency.orders} orders`) +
      stat(`${s.p95} s`, "p95 fill → repaid") +
      stat(`${latency.fillToHubSeconds.median} s`, "median fill → Reactive") +
      stat(pct(latency.repaidOnChosenChainShare || 0), "repaid on the chain the solver chose");
  } else {
    $("#latency-stats").innerHTML = stat("–", "median fill → repaid") + stat("–", "p95") + stat("–", "fill → Reactive") + stat("–", "repaid on chosen chain");
  }
  if (Array.isArray(latencyRows) && latencyRows.length) {
    const short = (u) => u.split("/").pop().slice(0, 8) + "…";
    $("#latency-rows").innerHTML = latencyRows
      .map((r) => {
        const paid = (r.paidTx || []).map((u, i) => `<a href="${u}" target="_blank" rel="noopener">paid${r.paidTx.length > 1 ? i + 1 : ""}</a>`).join("");
        return `<tr><td class="mono">${r.orderId.slice(0, 10)}…</td><td>${r.route}</td><td class="mono">${r.fillToHub} s</td><td class="mono">${r.hubToPaid} s</td><td class="mono"><strong>${r.fillToRepay} s</strong></td><td>${r.paidOn || r.repayChain}${r.repaidOnChosenChain ? " ✓ chosen" : ` (asked ${r.repayChain})`}</td><td class="txs"><a href="${r.fillTx}" target="_blank" rel="noopener">fill</a><a href="${r.hubTx}" target="_blank" rel="noopener">react</a>${paid}</td></tr>`;
      })
      .join("");
  }
  if (deployments && deployments.hub) {
    $("#deploy-line").innerHTML =
      `FloatHub (Lasna) <a href="https://lasna.reactscan.net/address/${deployments.hub.address}" target="_blank" rel="noopener" class="mono">${deployments.hub.address}</a> · ` +
      `Spoke Base Sepolia <a href="https://sepolia.basescan.org/address/${deployments.spokeBase.address}" target="_blank" rel="noopener" class="mono">${deployments.spokeBase.address.slice(0, 10)}…</a> · ` +
      `Spoke Unichain Sepolia <a href="https://sepolia.uniscan.xyz/address/${deployments.spokeUnichain.address}" target="_blank" rel="noopener" class="mono">${deployments.spokeUnichain.address.slice(0, 10)}…</a>`;
  }

  // ---------------------------------------------------------------- proof
  if (tests) $("#p-tests").textContent = tests.passing;
  if (finality) {
    const t = finality.totals;
    $("#p-loss").textContent = "$" + t.float.userLossUsd.toFixed(0);
    $("#p-loss-l").textContent = `user loss across ${t.reorgedFills + t.phantomDeposits} injected reorgs in ${t.runs} random runs`;
    $("#p-naive").textContent = t.naive.wrongPayments;
  }
  if (capital) $("#p-net").textContent = pct(capital.nettingTokenMatched.USD.instant);
})();
