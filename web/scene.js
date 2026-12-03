// The loop, drawn flat. Three stations: Unichain (where the solver spends), Reactive (where the ledger
// decides) and Base (where the user deposits). Orders travel as short drawn strokes along dashed routes;
// the repayment comes back on the lower route. Reactive's dial ticks once a second, one tick per block.
//
// new LoopScene(canvas, { flow })      ambient: replays real Across order timing (web/data/flow.json)
// scene.step(key)                      replay: shows one step of a real order (open, fill, react, paid, check, final)
(function () {
  const C = {
    base: "#4c8dff",
    lasna: "#22d3ee",
    uni: "#ff4fa3",
    ink: "#eef2f8",
    muted: "#94a0b8",
    faint: "#7a869e",
    line: "rgba(148,163,184,0.30)",
  };
  // Mirror of the usual layout: Unichain on the left, Base on the right, Reactive above the middle.
  const STATIONS = {
    uni: { x: 0.17, y: 0.66, color: C.uni, name: "Unichain", role: "the solver spends here" },
    lasna: { x: 0.5, y: 0.3, color: C.lasna, name: "Reactive", role: "the ledger decides here" },
    base: { x: 0.83, y: 0.66, color: C.base, name: "Base", role: "the user deposits here" },
  };
  // Upper routes carry news into the ledger; lower routes carry money back out.
  const ROUTES = {
    baseIn: { from: "base", to: "lasna", lift: -0.16 },
    uniIn: { from: "uni", to: "lasna", lift: -0.16 },
    uniOut: { from: "lasna", to: "uni", lift: 0.3 },
    baseOut: { from: "lasna", to: "base", lift: 0.3 },
  };

  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix = (a, b, t) => {
    const x = hex(a), y = hex(b);
    return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
  };
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  class LoopScene {
    constructor(canvas, opts = {}) {
      this.c = canvas;
      this.x = canvas.getContext("2d");
      this.opts = opts;
      this.packets = [];
      this.flashes = [];
      this.highlight = null;
      this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
      this.reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.visible = true;
      this.t0 = performance.now();
      this.flowIdx = 0;
      this.flowClock = 0;
      this.resize();
      new ResizeObserver(() => this.resize()).observe(canvas);
      new IntersectionObserver(([e]) => (this.visible = e.isIntersecting), { threshold: 0.01 }).observe(canvas);
      if (opts.parallax !== false) {
        window.addEventListener("pointermove", (e) => {
          const r = canvas.getBoundingClientRect();
          this.pointer.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
          this.pointer.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
        });
      }
      this.last = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - this.last) / 1000);
        this.last = now;
        if (this.visible) this.frame(now, this.reduce ? 0 : dt);
        if (!this.reduce) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      if (this.reduce) setTimeout(() => this.frame(performance.now(), 0), 50);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = this.c.getBoundingClientRect();
      this.w = r.width;
      this.h = r.height;
      this.c.width = Math.max(1, Math.round(r.width * dpr));
      this.c.height = Math.max(1, Math.round(r.height * dpr));
      this.x.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.narrow = r.width < 640;
    }

    pos(key) {
      const s = STATIONS[key];
      const px = this.pointer.x * 10 * (key === "lasna" ? -0.6 : 1);
      const py = this.pointer.y * 6 * (key === "lasna" ? -0.6 : 1);
      const xs = this.narrow ? 0.5 + (s.x - 0.5) * 1.12 : s.x;
      return { x: xs * this.w + px, y: s.y * this.h + py };
    }

    curve(route) {
      const r = ROUTES[route];
      const a = this.pos(r.from), b = this.pos(r.to);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + r.lift * this.h };
      return (u) => ({
        x: (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * m.x + u * u * b.x,
        y: (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * m.y + u * u * b.y,
      });
    }

    // ---- what can happen
    emit(route, { dur = 1.4, delay = 0, weight = 1, onDone = null } = {}) {
      this.packets.push({ route, dur, age: -delay, weight, onDone });
    }
    flash(station, { delay = 0, dur = 0.9 } = {}) {
      this.flashes.push({ station, age: -delay, dur });
    }

    /** Ambient: one real order, played as the four things that happen to it. */
    order(fromBase, usd) {
      const w = Math.max(0.6, Math.min(2.2, 0.55 + Math.log10(Math.max(usd, 1)) * 0.35));
      const origin = fromBase ? "base" : "uni";
      const dest = fromBase ? "uni" : "base";
      this.flash(origin, { dur: 0.7 });
      this.emit(fromBase ? "baseIn" : "uniIn", { dur: 1.5, weight: w }); // the deposit is seen
      this.flash(dest, { delay: 0.9, dur: 0.8 }); // the solver fills on the destination
      this.emit(fromBase ? "uniIn" : "baseIn", { dur: 1.1, delay: 1.0, weight: w }); // the fill is seen
      this.emit(fromBase ? "uniOut" : "baseOut", { dur: 1.0, delay: 2.15, weight: w, onDone: this.opts.onRepaid }); // repaid where it spent
      if (this.opts.onOrder) this.opts.onOrder();
    }

    /** Replay: show one step of a real order. */
    step(key) {
      this.highlight = key;
      this.packets = [];
      this.flashes = [];
      if (key === "open") { this.flash("base", { dur: 1.6 }); this.emit("baseIn", { dur: 1.6, weight: 1.6 }); }
      if (key === "fill") { this.flash("uni", { dur: 1.6 }); }
      if (key === "react") { this.emit("uniIn", { dur: 1.2, weight: 1.6 }); this.flash("lasna", { delay: 1.1, dur: 1.4 }); }
      if (key === "paid") { this.emit("uniOut", { dur: 1.2, weight: 1.8 }); this.flash("uni", { delay: 1.1, dur: 1.4 }); }
      if (key === "check") { this.emit("uniOut", { dur: 1.4, weight: 0.9 }); this.emit("baseOut", { dur: 1.4, weight: 0.9 }); this.emit("uniIn", { dur: 1.2, delay: 1.5, weight: 0.9 }); this.emit("baseIn", { dur: 1.2, delay: 1.5, weight: 0.9 }); }
      if (key === "final") { ["uni", "lasna", "base"].forEach((s, i) => this.flash(s, { delay: i * 0.18, dur: 1.8 })); }
    }

    // ---- drawing
    frame(now, dt) {
      const x = this.x;
      const t = (now - this.t0) / 1000;
      this.pointer.x += (this.pointer.tx - this.pointer.x) * 0.04;
      this.pointer.y += (this.pointer.ty - this.pointer.y) * 0.04;
      x.clearRect(0, 0, this.w, this.h);

      // Ambient: feed real orders at the flow's own rhythm, sped up.
      if (this.opts.flow && this.opts.flow.length && !this.highlight) {
        this.flowClock += dt * (this.opts.speed || 6);
        const f = this.opts.flow;
        let guard = 0;
        while (guard++ < 4 && this.flowIdx < f.length && f[this.flowIdx].t <= this.flowClock) {
          const o = f[this.flowIdx++];
          if (this.packets.length < 60) this.order(o.fromBase, o.usd);
        }
        if (this.flowIdx >= f.length) { this.flowIdx = 0; this.flowClock = 0; }
      }

      // Routes: dashed hairlines.
      x.lineWidth = 1;
      x.setLineDash([2, 6]);
      for (const k of Object.keys(ROUTES)) {
        const p = this.curve(k);
        const lit = this.highlight && this.routeLit(k);
        x.strokeStyle = lit ? "rgba(238,242,248,0.38)" : C.line;
        x.beginPath();
        for (let i = 0; i <= 48; i++) {
          const q = p(i / 48);
          i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y);
        }
        x.stroke();
      }
      x.setLineDash([]);

      // Packets: a short drawn stroke with a fading trail.
      this.packets = this.packets.filter((pk) => {
        pk.age += dt;
        if (pk.onDone && pk.age >= pk.dur) { pk.onDone(); pk.onDone = null; }
        return pk.age < pk.dur + 0.4;
      });
      for (const pk of this.packets) {
        if (pk.age < 0) continue;
        const u = ease(Math.min(1, pk.age / pk.dur));
        const r = ROUTES[pk.route];
        const p = this.curve(pk.route);
        const a = STATIONS[r.from].color, b = STATIONS[r.to].color;
        const fade = pk.age > pk.dur ? 1 - (pk.age - pk.dur) / 0.4 : 1;
        const tail = 0.16;
        const steps = 14;
        for (let i = 0; i < steps; i++) {
          const u0 = Math.max(0, u - tail * (i / steps));
          const u1 = Math.max(0, u - tail * ((i + 1) / steps));
          if (u0 <= 0) break;
          const q0 = p(u0), q1 = p(u1);
          x.strokeStyle = mix(a, b, u0);
          x.globalAlpha = fade * (1 - i / steps) * 0.95;
          x.lineWidth = (1 - i / steps) * 3.2 * pk.weight;
          x.beginPath();
          x.moveTo(q0.x, q0.y);
          x.lineTo(q1.x, q1.y);
          x.stroke();
        }
        x.globalAlpha = 1;
      }

      // Stations: boxy, flat, colored only by which chain they are.
      this.flashes = this.flashes.filter((f) => (f.age += dt) < f.dur);
      for (const key of Object.keys(STATIONS)) {
        const s = STATIONS[key];
        const q = this.pos(key);
        const fl = this.flashes.filter((f) => f.station === key && f.age >= 0).reduce((m, f) => Math.max(m, 1 - f.age / f.dur), 0);
        const dim = this.highlight && !this.stationLit(key) ? 0.45 : 1;
        x.globalAlpha = dim;
        // pulse square, drawn outward on a flash
        if (fl > 0) {
          const grow = 24 + (1 - fl) * 34;
          x.strokeStyle = s.color;
          x.globalAlpha = dim * fl * 0.8;
          x.lineWidth = 1;
          x.strokeRect(q.x - grow / 2, q.y - grow / 2, grow, grow);
          x.globalAlpha = dim;
        }
        x.fillStyle = "#070a13";
        x.fillRect(q.x - 12, q.y - 12, 24, 24);
        x.strokeStyle = s.color;
        x.lineWidth = 1.5;
        x.strokeRect(q.x - 12, q.y - 12, 24, 24);
        x.fillStyle = s.color;
        x.fillRect(q.x - 4, q.y - 4, 8, 8);

        if (key === "lasna") this.dial(q, t, dim);

        // labels
        x.textAlign = "center";
        x.fillStyle = s.color;
        x.font = "600 13px Geist, ui-sans-serif, system-ui";
        const ly = key === "lasna" ? q.y - 58 : q.y + 38;
        x.fillText(s.name, q.x, ly);
        x.fillStyle = C.muted;
        x.font = "12px Geist, ui-sans-serif, system-ui";
        if (!this.narrow) x.fillText(s.role, q.x, ly + 17);
        x.globalAlpha = 1;
      }
    }

    // Reactive's dial: 12 ticks, one lights each second (Omni makes a block about every second).
    dial(q, t, dim) {
      const x = this.x;
      const n = 12, r0 = 26, r1 = 34;
      const on = Math.floor(t) % n;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const lit = i === on;
        x.strokeStyle = lit ? C.lasna : "rgba(148,163,184,0.38)";
        x.globalAlpha = dim * (lit ? 1 : 0.9);
        x.lineWidth = lit ? 2 : 1;
        x.beginPath();
        x.moveTo(q.x + Math.cos(a) * r0, q.y + Math.sin(a) * r0);
        x.lineTo(q.x + Math.cos(a) * r1, q.y + Math.sin(a) * r1);
        x.stroke();
      }
      x.globalAlpha = dim;
    }

    routeLit(k) {
      const h = this.highlight;
      return (
        (h === "open" && k === "baseIn") ||
        (h === "react" && k === "uniIn") ||
        (h === "paid" && k === "uniOut") ||
        (h === "check")
      );
    }
    stationLit(k) {
      const h = this.highlight;
      if (h === "open") return k === "base";
      if (h === "fill") return k === "uni";
      if (h === "react") return k === "lasna" || k === "uni";
      if (h === "paid") return k === "uni" || k === "lasna";
      return true;
    }
  }

  window.LoopScene = LoopScene;
})();
