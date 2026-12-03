// Float site. Every number comes from web/data/*.json, generated from docs/runs by
// scripts/build-site-data.js. The race uses the same replay logic as scripts/eval-capital.js.
(async function () {
  const get = async (f) => {
    try {
      const r = await fetch(`data/${f}`, { cache: "no-store" });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  const [flow, capital, finality, liveA, liveB, deployments, tests, coverage, replay, liveC, benchSum, docsCheck] = await Promise.all(
    ["flow.json", "capital.json", "finality.json", "latency-orders.json", "latency-orders-erc7683.json", "deployments.json", "tests.json", "coverage.json", "replay.json", "latency-orders-bench.json", "latency-summary-bench.json", "docs-check.json"].map(get)
  );
  const $ = (s, el = document) => el.querySelector(s);
  // Deep links: #replay/3 opens step 3 of the real loop, #race/0.5 shows the race half way, #id scrolls there.
  const deep = (location.hash || "").slice(1).split("/");
  const money = (x) => "$" + Math.round(x).toLocaleString("en-US");
  const pct = (x) => Math.round(x * 100) + "%";

  // ---------------------------------------------------------------- bands draw their rule in
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { rootMargin: "0px 0px -10% 0px" });
  document.querySelectorAll(".band").forEach((b) => io.observe(b));

  // ---------------------------------------------------------------- live numbers (both runs together)
  const live = [...(liveA || []), ...(liveB || []), ...(liveC || [])];
  const sorted = live.map((r) => r.fillToRepay).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  const worst = sorted.length ? sorted[sorted.length - 1] : null;
  const chosen = live.length ? live.filter((r) => r.repaidOnChosenChain).length / live.length : null;
  if (median !== null) {
    $("#s-latency").textContent = median;
    $("#s-latency-label").textContent = `Live median, ${live.length} orders`;
    $("#n-median").textContent = `${median} s`;
    $("#n-p95").textContent = `${worst} s`;
    $("#n-p95").nextElementSibling.textContent = `slowest of ${live.length} live orders`;
    $("#n-chosen").textContent = pct(chosen);
    $("#n-final").textContent = benchSum && benchSum.wallFillToRepaySeconds ? `${benchSum.wallFillToRepaySeconds.median} s` : `${live.length}`;
    $("#n-final").nextElementSibling.textContent = benchSum && benchSum.wallFillToRepaySeconds ? `wall clock, fill sent to repayment seen (${benchSum.wallFillToRepaySeconds.n} orders)` : "live orders";
  }
  if (capital) {
    const k = capital.newcomer.find((b) => b.capitalUsd === 1000);
    const slow = k.results[0], fast = k.results[2];
    $("#s-served").textContent = Math.round(fast.shareOfOrders * 100);
  }
  if (finality) {
    const t = finality.totals;
    $("#s-loss").textContent = Math.round(t.float.userLossUsd);
  }
  if (tests) $("#p-tests").textContent = tests.passing;
  if (docsCheck) $("#p-refs").textContent = docsCheck.links;
  if (coverage) $("#p-cov").textContent = Math.round(coverage.total.lines) + "%";

  // ---------------------------------------------------------------- the loop, behind the hero
  const ambient = flow
    ? flow.orders.filter(([, , o, d]) => o === 8453 || d === 8453).map(([t, usd, o]) => ({ t, usd, fromBase: o === 8453 }))
    : [];
  let nOrders = 0, nRepaid = 0;
  if (window.LoopScene)
    new window.LoopScene($("#hero-scene"), {
      flow: ambient,
      speed: 6,
      onOrder: () => ($("#t-orders").textContent = (++nOrders).toLocaleString("en-US")),
      onRepaid: () => ($("#t-repaid").textContent = (++nRepaid).toLocaleString("en-US")),
    });

  // ---------------------------------------------------------------- the race
  const orders = flow ? flow.orders.map(([t, usd]) => ({ t, usd })) : [];
  const floatDelay = median || 2;
  $("#float-tag").textContent = `${floatDelay} s, measured on testnet`;
  const SLOW = 5400, SPEED = 50;
  const startClock = flow ? Date.parse(flow.from) : 0;
  let bankroll = 1000;
  const lane = (el, delay) => ({ el, delay, bal: 0, pending: [], served: 0, volume: 0, i: 0, ticks: [] });
  const lanes = [lane($("#lane-slow"), SLOW), lane($("#lane-fast"), floatDelay)];
  const clock = (t) => new Date(startClock + t * 1000).toISOString().slice(11, 19) + " UTC";
  const wait = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h} h ${m} min` : m ? `${m} min ${x} s` : `${x} s`;
  };
  function reset() {
    for (const L of lanes) {
      Object.assign(L, { bal: bankroll, pending: [], served: 0, volume: 0, i: 0, ticks: [] });
      render(L, 0);
    }
    $("#clock").textContent = clock(0);
  }
  function step(L, now) {
    while (L.i < orders.length && orders[L.i].t <= now) {
      const o = orders[L.i++];
      while (L.pending.length && L.pending[0].at <= o.t) L.bal += L.pending.shift().amt;
      if (o.usd > bankroll) continue;
      if (L.bal >= o.usd) {
        L.bal -= o.usd;
        L.pending.push({ at: o.t + L.delay, amt: o.usd });
        L.pending.sort((a, b) => a.at - b.at);
        L.served++;
        L.volume += o.usd;
        L.ticks.unshift({ ok: true, usd: o.usd });
      } else L.ticks.unshift({ ok: false, usd: o.usd });
      if (L.ticks.length > 9) L.ticks.length = 9;
    }
    while (L.pending.length && L.pending[0].at <= now) L.bal += L.pending.shift().amt;
  }
  function render(L, now) {
    const q = (k) => L.el.querySelector(`[data-k="${k}"]`);
    q("orders").textContent = L.served.toLocaleString("en-US");
    q("volume").textContent = money(L.volume);
    q("balance").textContent = money(L.bal);
    q("free").style.width = Math.max(0, Math.min(100, (L.bal / bankroll) * 100)) + "%";
    let s = "Waiting for the first order";
    if (now > 0) {
      if (L.bal < 1 && L.pending.length) s = `Out of money. Next repayment in ${wait(L.pending[0].at - now)}`;
      else if (L.pending.length) s = `${money(bankroll - L.bal)} out with users, coming back`;
      else s = "All money in hand";
    }
    q("status").textContent = s;
    q("ticker").innerHTML = L.ticks
      .map((t) => `<li class="${t.ok ? "" : "miss"}"><span>${t.ok ? '<span class="yes">Served</span>' : '<span class="no">Missed</span>, no money free'}</span><span>${money(t.usd)}</span></li>`)
      .join("");
  }
  let raf = null;
  function run() {
    cancelAnimationFrame(raf);
    reset();
    const end = orders.length ? orders[orders.length - 1].t + 1 : 0;
    const t0 = performance.now();
    $("#play").disabled = true;
    $("#play").textContent = "Racing";
    const frame = (ts) => {
      const now = Math.min(end, ((ts - t0) / 1000) * SPEED);
      for (const L of lanes) { step(L, now); render(L, now); }
      $("#clock").textContent = clock(now);
      if (now < end) raf = requestAnimationFrame(frame);
      else { $("#play").disabled = false; $("#play").textContent = "Run it again"; }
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
      $("#play").textContent = "Start the race";
      reset();
    })
  );
  reset();
  // Start the race the first time it scrolls into view, once.
  if (deep[0] === "race" && deep[1] !== undefined) {
    const end = orders.length ? orders[orders.length - 1].t + 1 : 0;
    const now = Math.max(0, Math.min(1, Number(deep[1]))) * end;
    for (const L of lanes) { step(L, now); render(L, now); }
    $("#clock").textContent = clock(now);
  } else {
    new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { run(); o.disconnect(); } }), { threshold: 0.35 }).observe($("#race"));
  }

  // ---------------------------------------------------------------- the replay
  if (replay) {
    const short = (u) => u.split("/").pop().slice(0, 6) + "…" + u.slice(-4);
    $("#replay-id").textContent = `order ${replay.orderId.slice(0, 10)}…, ${replay.route.replace("->", "to")}`;
    $("#steps").innerHTML = replay.steps
      .map((s, i) => `<li data-i="${i}"><span><b>${s.title}</b><small>${s.detail}</small></span><a href="${s.tx}" target="_blank" rel="noopener">${short(s.tx)}</a></li>`)
      .join("");
    const scene = window.LoopScene ? new window.LoopScene($("#replay-scene"), { parallax: false }) : null;
    let cur = -1, timer = null;
    const show = (i) => {
      cur = Math.max(0, Math.min(replay.steps.length - 1, i));
      document.querySelectorAll("#steps li").forEach((li, j) => {
        li.classList.toggle("on", j === cur);
        li.classList.toggle("done", j < cur);
      });
      const s = replay.steps[cur];
      $("#replay-t").textContent = s.t === null ? "later" : (s.t > 0 ? "+" : "") + s.t + " s";
      if (scene) scene.step(s.key);
    };
    const stop = () => { clearInterval(timer); timer = null; $("#replay-play").textContent = "Play"; };
    const play = () => {
      if (timer) return stop();
      if (cur >= replay.steps.length - 1) cur = -1;
      show(cur + 1);
      $("#replay-play").textContent = "Pause";
      timer = setInterval(() => (cur >= replay.steps.length - 1 ? stop() : show(cur + 1)), 2600);
    };
    $("#replay-play").addEventListener("click", play);
    $("#replay-next").addEventListener("click", () => { stop(); show(cur + 1); });
    $("#replay-prev").addEventListener("click", () => { stop(); show(cur - 1); });
    document.querySelectorAll("#steps li").forEach((li) => li.addEventListener("click", (e) => { if (e.target.tagName !== "A") { stop(); show(Number(li.dataset.i)); } }));
    if (deep[0] === "replay" && deep[1]) show(Number(deep[1]) - 1);
    else {
      show(0);
      new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { play(); o.disconnect(); } }), { threshold: 0.4 }).observe($("#replay"));
    }
  }

  // ---------------------------------------------------------------- how it works draws itself as you read
  document.querySelectorAll(".how-svg .route").forEach((p) => p.style.setProperty("--len", Math.ceil(p.getTotalLength())));
  const howIo = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    const n = Number(e.target.dataset.step);
    for (let i = 1; i <= n; i++) {
      document.querySelector(`.how-svg .draw[data-step="${i}"]`).classList.add("on");
      document.querySelector(`.how-steps li[data-step="${i}"]`).classList.add("on");
    }
  }), { rootMargin: "0px 0px -35% 0px" });
  document.querySelectorAll(".how-steps li").forEach((li) => howIo.observe(li));
  if (deep[0] === "how" && deep[1]) {
    for (let i = 1; i <= Number(deep[1]); i++) {
      document.querySelector(`.how-svg .draw[data-step="${i}"]`).classList.add("on");
      document.querySelector(`.how-steps li[data-step="${i}"]`).classList.add("on");
    }
  }

  // ---------------------------------------------------------------- live table
  if (live.length) {
    const label = (k) => `<span class="chain-${k === "base" ? "base" : "uni"}">${k === "base" ? "Base" : "Unichain"}</span>`;
    const route = (r) => r.route.split(" -> ").map(label).join(" to ");
    const paidOn = (r) => r.paidOn.split("+").map(label).join(" + ");
    const rows = live.slice().sort((a, b) => a.fillToRepay - b.fillToRepay);
    $("#live-rows").innerHTML = rows
      .map((r) => `<tr><td class="mono">${r.orderId.slice(0, 10)}…</td><td>${route(r)}</td><td class="mono">${r.fillToRepay} s</td><td>${paidOn(r)}</td><td><a href="${r.fillTx}" target="_blank" rel="noopener">fill</a><a href="${r.hubTx}" target="_blank" rel="noopener">react</a>${r.paidTx.map((u, i) => `<a href="${u}" target="_blank" rel="noopener">paid${r.paidTx.length > 1 ? " " + (i + 1) : ""}</a>`).join("")}</td></tr>`)
      .join("");
    // Show eight rows; the rest on request.
    const trs = [...document.querySelectorAll("#live-rows tr")];
    if (trs.length > 8) {
      trs.slice(8).forEach((tr) => (tr.hidden = true));
      const b = document.createElement("button");
      b.className = "btn more";
      b.textContent = `Show all ${trs.length} orders`;
      b.addEventListener("click", () => { trs.forEach((tr) => (tr.hidden = false)); b.remove(); });
      $(".table-wrap").after(b);
    }
  }
  if (deployments && deployments.hub) {
    const a = (u, t) => `<a href="${u}" target="_blank" rel="noopener" class="mono">${t}</a>`;
    $("#deploy-line").innerHTML =
      `Hub on Reactive Lasna ${a(`https://lasna.reactscan.net/address/${deployments.hub.address}`, deployments.hub.address.slice(0, 10) + "…")}, ` +
      `spokes on Base Sepolia ${a(`https://sepolia.basescan.org/address/${deployments.spokeBase.address}`, deployments.spokeBase.address.slice(0, 10) + "…")} and Unichain Sepolia ${a(`https://sepolia.uniscan.xyz/address/${deployments.spokeUnichain.address}`, deployments.spokeUnichain.address.slice(0, 10) + "…")}. ` +
      `Every row above links its transactions.`;
  }
  if (deep[0] && document.getElementById(deep[0])) {
    document.querySelectorAll(".band").forEach((b) => b.classList.add("in"));
    document.documentElement.style.scrollBehavior = "auto";
    // ?shot: capture mode for the demo film. Show only the linked section, at the top, so a headless
    // browser can photograph it without scrolling.
    if (new URLSearchParams(location.search).has("shot")) {
      document.documentElement.classList.add("shot");
      document.querySelectorAll("main > .band").forEach((b) => { if (b.id !== deep[0]) b.hidden = true; });
    }
    if (document.documentElement.classList.contains("shot")) window.scrollTo(0, 0); // the section is the only one shown
    else document.getElementById(deep[0]).scrollIntoView({ behavior: "instant", block: "start" });
  }
})();
