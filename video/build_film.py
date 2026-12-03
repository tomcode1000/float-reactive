"""Generate the HyperFrames project for the Float demo film from the narration cue sheet and the shots.
Picture: real screens of the site at laptop size; the camera eases in on what the narration is about and
back out; rings and labels mark the number being talked about; each scene settles in with a short scale-in.
Sound: narration, a music bed ducked under it, and soft UI sounds on visible actions (Pixabay-licensed,
from the HyperFrames media library). Run: python video/build_film.py"""

import re
from pathlib import Path

V = Path(__file__).resolve().parent
FILM = V / "film"
(FILM / "compositions").mkdir(exist_ok=True)

# The site's design language (after Lien): void black, key-shadow cards with soft corners, Mist actions.
BG, SURFACE, LINE, LINE2, INK, MUTED, FAINT = "#040506", "#07080a", "#1d1e21", "#363739", "#ffffff", "#9c9c9d", "#8a8b8c"
BASE, LASNA, UNI, SAFE, CAUTION, MIST, IRON = "#63a1ff", "#5ed6e8", "#ff72b6", "#59d499", "#f5b85a", "#e6e6e6", "#454647"
KEY = "box-shadow: rgba(255,255,255,0.05) 0 1px 0 0 inset, rgba(255,255,255,0.09) 0 0 0 1px, rgba(0,0,0,0.2) 0 -1px 0 0 inset;"

FONTS = """
@font-face { font-family: 'Geist Mono'; src: url('assets/fonts/GeistMono.woff2') format('woff2'); font-weight: 400 500; }"""

GRID = "background: radial-gradient(closest-side at 50% 20%, rgba(4,63,150,0.38), rgba(6,18,37,0.12) 60%, transparent 85%);"

# ---------------------------------------------------------------- timing from the cue sheet
rows = re.findall(r"^\| (\d+) \| \w+ \| (\d+):([\d.]+) \| ([\d.]+)s \|", (V / "vo" / "cues.md").read_text(encoding="utf-8"), re.M)
CUES = [(int(m) * 60 + float(s), float(d)) for _, m, s, d in rows]
TOTAL = round(CUES[-1][0] + CUES[-1][1] + 3.0, 2)
XF = 0.6
VO = 140.23  # length of assets/narration.mp3
DRAWN = {"s01", "s02", "s03", "s04"}
SFX_LEN = {"click-soft": 0.37, "pop": 0.72, "ping": 1.32, "chime": 2.5, "whoosh-short": 0.57}
SFX = []  # (absolute time, name, volume)
CUR = {"start": 0.0}
# One small label per scene, top left: which part of the story this is.
TAGS = {"s01": "One payment", "s02": "Who really paid", "s03": "The problem", "s04": "The result",
        "s05": "What we built", "s06": "How it works", "s07": "Live on testnet", "s08": "What it changes",
        "s09": "Is it safe", "s10": "Open, and proven", "s11": "Measured"}


def sfx(t, name, vol=0.5):
    """A sound at scene-local time t."""
    SFX.append((round(CUR["start"] + t, 2), name, vol))
STARTS = [0.0] + [round(st - XF, 2) for st, _ in CUES[1:]]
ENDS = [round(STARTS[i + 1] + XF, 2) for i in range(len(STARTS) - 1)] + [TOTAL]


def wrap(sid, dur, css, body, tl):
    """One scene file: styles, markup and its timeline inside <template>; a fade-in for the crossfade."""
    return f"""<template>
  <style>{FONTS}
    #root {{ position: absolute; inset: 0; overflow: hidden; background: {BG}; font-family: Inter, sans-serif; color: {INK}; }}
    #{sid}-in {{ position: absolute; inset: 0; transform-origin: 50% 50%; }}
    #{sid}-move {{ position: absolute; inset: 0; transform-origin: 50% 45%; }}
    #{sid}-tag {{ position: absolute; right: 96px; top: 64px; display: flex; align-items: center; gap: 14px; padding: 12px 22px; border-radius: 999px;
      background: rgba(7,8,10,0.78); box-shadow: rgba(255,255,255,0.12) 0 0 0 1px inset, rgba(0,0,0,0.4) 0 10px 30px; font-size: 28px; font-weight: 500; color: {INK}; z-index: 50; }}
    #{sid}-tag i {{ width: 10px; height: 10px; border-radius: 99px; background: {LASNA}; box-shadow: 0 0 12px {LASNA}; }}
    .mono {{ font-family: 'Geist Mono', 'IBM Plex Mono', monospace; }}
{css}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="1920" data-height="1080">
    <div id="{sid}-clip" class="clip" data-start="0" data-duration="{dur}" data-layout-allow-overflow>
      <div id="{sid}-in">
        <div id="{sid}-move">
{body}
        </div>
        <div id="{sid}-tag"><i></i><span>{TAGS[sid]}</span></div>
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    tl.fromTo("#{sid}-in", {{ opacity: {0 if sid != 's01' else 1}, scale: {1 if sid == 's01' else 1.035} }}, {{ opacity: 1, scale: 1, duration: {XF}, ease: "power3.out" }}, 0);
    tl.fromTo("#{sid}-tag", {{ opacity: 0, x: -16 }}, {{ opacity: 1, x: 0, duration: 0.45, ease: "power2.out" }}, 0.5);
{tl}
{"" if sid not in DRAWN else f'    tl.fromTo("#{sid}-move", {{ scale: 1 }}, {{ scale: 1.03, duration: {dur - 0.05:.2f}, ease: "none" }}, 0);'}
    window.__timelines["{sid}"] = tl;
  </script>
</template>
"""


def fade(sel, at, d=0.25, y=0):
    return f'    tl.fromTo("{sel}", {{ opacity: 0, y: {y} }}, {{ opacity: 1, y: 0, duration: {d}, ease: "power1.out" }}, {at:.2f});'


def shots(sid, dur, frames, drift=0.012, cam=(), marks=(), chips=()):
    """Full-frame stills crossfading in turn. cam: (t, cx, cy, scale[, d]) eases the camera so (cx, cy) of the
    1920 x 1080 shot sits in the centre at that zoom (scale 1 = the whole shot). marks: rings with an optional
    label, drawn in shot coordinates so they move with the camera: dict(t, x, y, w, h, label, color, out).
    chips: captions fixed to the screen, bottom left: (t_in, t_out, text, color)."""
    css = f"""    #{sid}-drift {{ position: absolute; inset: 0; transform-origin: 50% 50%; }}
    #{sid}-stack {{ position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; transform-origin: 0 0; }}
    .ring {{ position: absolute; border-radius: 16px; border: 3px solid var(--c); box-shadow: 0 0 0 6px color-mix(in srgb, var(--c) 18%, transparent), 0 0 40px color-mix(in srgb, var(--c) 45%, transparent); }}
    .ring.below b {{ bottom: auto; top: calc(100% + 14px); }}
    .ring b {{ position: absolute; left: -3px; bottom: calc(100% + 14px); white-space: nowrap; padding: 10px 18px; border-radius: 10px; background: var(--c); color: #040506; font-size: 30px; font-weight: 700; }}
    .chip {{ position: absolute; left: 96px; bottom: 72px; display: flex; align-items: center; gap: 14px; padding: 14px 24px; border-radius: 14px; background: rgba(7,8,10,0.86);
      box-shadow: rgba(255,255,255,0.12) 0 0 0 1px inset, rgba(0,0,0,0.45) 0 12px 30px; font-size: 30px; font-weight: 500; color: #fff; z-index: 40; }}
    .chip i {{ width: 12px; height: 12px; border-radius: 99px; background: var(--c); box-shadow: 0 0 12px var(--c); }}
"""
    body, tl = [f'        <div id="{sid}-drift"><div id="{sid}-stack">'], []
    for k, (img, at, kind) in enumerate(frames):
        fid = f"{sid}-f{k}"
        if kind == "explorer":
            # Browser screenshots: show only the page area (no tabs, banner or taskbar), centred on white.
            css += f"    #{fid} {{ position: absolute; inset: 0; background: #ffffff; }}\n    #{fid} .win {{ position: absolute; left: 0; top: 145px; width: 1920px; height: 790px; overflow: hidden; }}\n    #{fid} img {{ position: absolute; left: 0; top: -215px; width: 1920px; height: 1080px; }}\n"
            body.append(f'          <div id="{fid}"><div class="win"><img src="assets/shots/{img}.png" alt=""></div></div>')
        else:
            css += f"    #{fid} {{ position: absolute; inset: 0; }}\n    #{fid} img {{ width: 1920px; height: 1080px; display: block; }}\n"
            body.append(f'          <div id="{fid}"><img src="assets/shots/{img}.png" alt=""></div>')
        if k > 0:
            tl.append(f'    tl.fromTo("#{fid}", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.35, ease: "sine.inOut" }}, {at:.2f});')
    for k, m in enumerate(marks):
        mid, c = f"{sid}-m{k}", m.get("color", LASNA)
        lab = f"<b>{m['label']}</b>" if m.get("label") else ""
        body.append(f'          <div id="{mid}" class="ring{' below' if m.get('below') else ''}" style="--c:{c}; left:{m["x"]}px; top:{m["y"]}px; width:{m["w"]}px; height:{m["h"]}px">{lab}</div>')
        tl.append(f'    tl.fromTo("#{mid}", {{ opacity: 0, scale: 1.08 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "back.out(1.6)" }}, {m["t"]:.2f});')
        if m.get("out"):
            tl.append(f'    tl.to("#{mid}", {{ opacity: 0, duration: 0.3 }}, {m["out"]:.2f});')
        else:
            tl.append(f'    tl.set("#{mid}", {{ opacity: 1 }}, {dur - 0.05:.2f});')
        sfx(m["t"], "pop", 0.35)
    body.append("        </div></div>")
    for k, (t_in, t_out, text, c) in enumerate(chips):
        cid = f"{sid}-c{k}"
        body.append(f'        <div id="{cid}" class="chip" style="--c:{c}"><i></i><span>{text}</span></div>')
        tl.append(f'    tl.fromTo("#{cid}", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }}, {t_in:.2f});')
        tl.append(f'    tl.to("#{cid}", {{ opacity: 0, duration: 0.25 }}, {t_out:.2f});')
    tl.insert(0, f'    tl.fromTo("#{sid}-drift", {{ scale: 1 }}, {{ scale: {1 + drift}, duration: {dur - 0.05:.2f}, ease: "none" }}, 0);')
    for c in cam:
        t, cx, cy, sc = c[:4]
        d = c[4] if len(c) > 4 else 1.2
        x = min(0, max(1920 - 1920 * sc, 960 - cx * sc))
        y = min(0, max(1080 - 1080 * sc, 540 - cy * sc))
        tl.append(f'    tl.to("#{sid}-stack", {{ x: {x:.1f}, y: {y:.1f}, scale: {sc}, duration: {d}, ease: "power2.inOut" }}, {t:.2f});')
    return css, "\n".join(body), "\n".join(tl)


# ---------------------------------------------------------------- drawn scenes
def s01(sid, dur):
    css = f"""    #{sid}-grid {{ position: absolute; inset: 0; {GRID} -webkit-mask-image: radial-gradient(ellipse 60% 60% at 50% 50%, #000, transparent); }}
    #{sid}-who {{ position: absolute; left: 260px; top: 180px; font-size: 30px; color: {MUTED}; }}
    #{sid}-card {{ position: absolute; left: 260px; top: 240px; width: 1400px; background: {SURFACE}; border-radius: 24px; overflow: hidden; {KEY} }}
    #{sid}-card .row {{ display: flex; justify-content: space-between; align-items: center; padding: 30px 44px; border-bottom: 1px solid {LINE}; font-size: 34px; }}
    #{sid}-card .k {{ color: {MUTED}; }}
    #{sid}-card h2 {{ font-size: 52px; font-weight: 500; padding: 40px 44px 30px; border-bottom: 1px solid {LINE}; }}
    .chip {{ display: inline-flex; align-items: center; gap: 14px; }}
    .sq {{ width: 16px; height: 16px; border-radius: 99px; display: inline-block; }}
    #{sid}-btn {{ position: relative; margin: 34px 44px; width: 260px; height: 76px; display: flex; align-items: center; justify-content: center; border-radius: 14px; background: #1b1c1e; font-size: 30px; font-weight: 500; }}
    #{sid}-btnfill {{ position: absolute; left: 44px; bottom: 34px; width: 260px; height: 76px; border-radius: 14px; background: {MIST}; }}
    #{sid}-status {{ position: absolute; right: 44px; bottom: 54px; font-size: 32px; color: {MUTED}; }}
    #{sid}-done {{ position: absolute; right: 44px; bottom: 54px; font-size: 32px; color: {SAFE}; }}
    #{sid}-done b {{ color: {INK}; font-weight: 500; margin-left: 18px; }}"""
    body = f"""        <div id="{sid}-grid"></div>
        <div id="{sid}-who" class="mono">Maya's shop, paying a supplier</div>
        <div id="{sid}-card">
          <h2>Pay supplier</h2>
          <div class="row"><span class="k">Amount</span><span>2,000 USDC</span></div>
          <div class="row"><span class="k">From</span><span class="chip"><i class="sq" style="background:{BASE}"></i>Base</span></div>
          <div class="row"><span class="k">To</span><span class="chip"><i class="sq" style="background:{UNI}"></i>Unichain</span></div>
          <div id="{sid}-btnfill"></div>
          <div id="{sid}-btn"><span id="{sid}-btnlabel">Send</span></div>
          <div id="{sid}-status" class="mono">Sending</div>
          <div id="{sid}-done" class="mono">Received on Unichain<b>2 s</b></div>
        </div>"""
    tl = "\n".join([
        f'    tl.set("#{sid}-btnfill", {{ opacity: 0 }}, 0);',
        f'    tl.set("#{sid}-status", {{ opacity: 0 }}, 0);', f'    tl.set("#{sid}-done", {{ opacity: 0 }}, 0);',
        f'    tl.to("#{sid}-btnfill", {{ opacity: 1, duration: 0.15 }}, 5.6);',
        f'    tl.to("#{sid}-btnlabel", {{ color: "{IRON}", duration: 0.15 }}, 5.6);',
        f'    tl.to("#{sid}-status", {{ opacity: 1, duration: 0.25 }}, 5.8);',
        f'    tl.to("#{sid}-status", {{ opacity: 0, duration: 0.2 }}, 7.8);',
        f'    tl.to("#{sid}-done", {{ opacity: 1, duration: 0.25 }}, 7.85);',
    ])
    sfx(5.6, "click-soft", 0.7)
    sfx(7.85, "ping", 0.35)
    return css, body, tl


def s02(sid, dur):
    css = f"""    #{sid}-grid {{ position: absolute; inset: 0; {GRID} opacity: 0.6; }}
    .col {{ position: absolute; top: 150px; width: 760px; height: 780px; border-radius: 24px; background: {SURFACE}; {KEY} }}
    .col h3 {{ font-size: 30px; font-weight: 600; padding: 24px 36px; border-bottom: 1px solid {LINE}; display: flex; align-items: center; gap: 14px; }}
    .box {{ position: absolute; left: 36px; right: 36px; border-radius: 16px; padding: 26px 30px; background: rgba(255,255,255,0.03); box-shadow: rgba(255,255,255,0.06) 0 0 0 1px inset; }}
    .box .t {{ font-size: 34px; font-weight: 500; }}
    .box .s {{ font-size: 28px; color: {MUTED}; margin-top: 10px; }}
    .sq {{ width: 16px; height: 16px; border-radius: 99px; display: inline-block; }}
    #{sid}-lock {{ position: absolute; left: 36px; top: 360px; font-size: 28px; color: {CAUTION}; }}"""
    body = f"""        <div id="{sid}-grid"></div>
        <div class="col" id="{sid}-base" style="left:160px"><h3><i class="sq" style="background:{BASE}"></i>Base</h3>
          <div class="box" style="top:120px"><div class="t">Maya, 2,000 USDC</div><div class="s">her money, still on Base</div></div>
          <div id="{sid}-lock" class="mono">locked until the solver is paid back</div>
        </div>
        <div class="col" id="{sid}-uni" style="left:1000px"><h3><i class="sq" style="background:{UNI}"></i>Unichain</h3>
          <div class="box" id="{sid}-solver" style="top:120px"><div class="t">Solver, a trading firm</div><div class="s">pays 2,000 USDC from its own balance</div></div>
          <div class="box" id="{sid}-supplier" style="top:420px"><div class="t">Maya's supplier</div><div class="s">receives 2,000 USDC</div></div>
        </div>"""
    tl = "\n".join([
        fade(f"#{sid}-base", 0.05, 0.3), fade(f"#{sid}-uni", 2.4, 0.3), fade(f"#{sid}-solver", 2.6),
        f'    tl.set("#{sid}-supplier", {{ opacity: 0 }}, 0);', f'    tl.set("#{sid}-lock", {{ opacity: 0 }}, 0);',
        f'    tl.to("#{sid}-supplier", {{ opacity: 1, duration: 0.3 }}, 4.6);',
        f'    tl.to("#{sid}-lock", {{ opacity: 1, duration: 0.3 }}, 7.4);',
    ])
    for t in (2.6, 4.6, 7.4):
        sfx(t, "pop", 0.3)
    return css, body, tl


def s03(sid, dur):
    css = f"""    #{sid}-grid {{ position: absolute; inset: 0; {GRID} opacity: 0.5; }}
    #{sid}-h {{ position: absolute; left: 200px; top: 170px; font-size: 30px; color: {MUTED}; }}
    #{sid}-bar {{ position: absolute; left: 200px; top: 260px; width: 1520px; height: 26px; border-radius: 99px; overflow: hidden; background: rgba(255,255,255,0.05); }}
    #{sid}-fill {{ position: absolute; left: 0; top: 0; height: 100%; width: 100%; border-radius: 99px; background: {CAUTION}; transform-origin: left; }}
    #{sid}-ticks {{ position: absolute; left: 200px; top: 304px; width: 1520px; display: flex; justify-content: space-between; font-size: 28px; color: {FAINT}; }}
    #{sid}-big {{ position: absolute; left: 200px; top: 400px; font-size: 140px; font-weight: 500; color: {CAUTION}; font-variant-numeric: tabular-nums; }}
    #{sid}-big small {{ font-size: 40px; color: {MUTED}; letter-spacing: 0; margin-left: 20px; font-weight: 400; }}
    #{sid}-mult {{ position: absolute; left: 200px; top: 640px; font-size: 52px; font-weight: 500; }}
    #{sid}-mult span {{ color: {MUTED}; font-weight: 400; }}
    #{sid}-src {{ position: absolute; left: 200px; bottom: 120px; font-size: 28px; color: {FAINT}; }}"""
    body = f"""        <div id="{sid}-grid"></div>
        <div id="{sid}-h" class="mono">the solver waits to be repaid, on Across</div>
        <div id="{sid}-bar"><div id="{sid}-fill"></div></div>
        <div id="{sid}-ticks" class="mono"><span>fill</span><span>30 min</span><span>60 min</span><span>repaid, about 90 min</span></div>
        <div id="{sid}-big">90<small>minutes of idle money, per fill</small></div>
        <div id="{sid}-mult">Thousands of customers <span>means</span> millions waiting.</div>
        <div id="{sid}-src" class="mono">Source: Across documentation, repayment roughly every 1.5 hours</div>"""
    tl = "\n".join([
        fade(f"#{sid}-h", 0.05), fade(f"#{sid}-bar", 0.1), fade(f"#{sid}-ticks", 0.15),
        f'    tl.fromTo("#{sid}-fill", {{ scaleX: 0 }}, {{ scaleX: 1, duration: {dur - 1.2:.2f}, ease: "none" }}, 0.6);',
        fade(f"#{sid}-big", 1.4, 0.3), fade(f"#{sid}-mult", 5.4, 0.3), fade(f"#{sid}-src", 1.0),
    ])
    return css, body, tl


def s04(sid, dur):
    rows = [("Top solver", 0.466, BASE, 3.6), ("Top three solvers", 0.861, LASNA, 6.0), ("The other eleven", 0.139, FAINT, 7.6)]
    css = f"""    #{sid}-h {{ position: absolute; left: 200px; top: 150px; font-size: 52px; font-weight: 500; }}
    #{sid}-sub {{ position: absolute; left: 200px; top: 226px; font-size: 28px; color: {FAINT}; }}
    .r {{ position: absolute; left: 200px; width: 1520px; height: 120px; display: grid; grid-template-columns: 340px 1fr 140px; align-items: center; gap: 30px; border-top: 1px solid {LINE}; }}
    .r .l {{ font-size: 30px; color: {MUTED}; }}
    .r .b {{ height: 30px; border-radius: 99px; transform-origin: left; }}
    .r .v {{ font-size: 44px; font-weight: 500; text-align: right; font-variant-numeric: tabular-nums; }}
    #{sid}-foot {{ position: absolute; left: 200px; top: 760px; font-size: 40px; font-weight: 500; color: {INK}; }}"""
    body = [f'        <div id="{sid}-h">Who fills Across today</div>',
            f'        <div id="{sid}-sub" class="mono">share of dollar volume, 804 real orders, 2 December 2026</div>']
    tl = [fade(f"#{sid}-h", 0.05), fade(f"#{sid}-sub", 0.15)]
    for k, (label, share, col, at) in enumerate(rows):
        body.append(f'        <div class="r" id="{sid}-r{k}" style="top:{330 + k * 130}px"><span class="l">{label}</span><div><div class="b" id="{sid}-b{k}" style="width:{share * 100:.1f}%; background:{col}"></div></div><span class="v">{round(share * 100)}%</span></div>')
        tl.append(fade(f"#{sid}-r{k}", at - 0.3))
        tl.append(f'    tl.fromTo("#{sid}-b{k}", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.9, ease: "power2.out" }}, {at:.2f});')
        sfx(at, "click-soft", 0.5)
    body.append(f'        <div id="{sid}-foot">Fewer competitors. Worse prices for everyone else.</div>')
    tl.append(fade(f"#{sid}-foot", 9.4, 0.3))
    return css, "\n".join(body), "\n".join(tl)


def logo_card(sid, dur, line, at=0.3, foot=None):
    css = f"""    #{sid}-c {{ position: absolute; left: 0; right: 0; top: 380px; text-align: center; }}
    #{sid}-c img {{ width: 150px; height: auto; }}
    #{sid}-c h1 {{ font-size: 96px; font-weight: 500; margin-top: 26px; }}
    #{sid}-c p {{ font-size: 36px; color: {MUTED}; margin-top: 16px; }}
    #{sid}-foot {{ position: absolute; left: 0; right: 0; bottom: 120px; text-align: center; font-size: 30px; color: {MUTED}; }}"""
    body = f"""        <div id="{sid}-c"><img src="assets/logo.svg" alt=""><h1>Float</h1><p>{line}</p></div>
        <div id="{sid}-foot" class="mono">{foot or ''}</div>"""
    tl = "\n".join([fade(f"#{sid}-c", at, 0.4), fade(f"#{sid}-foot", at + 0.8, 0.4)])
    return css, body, tl


def s05(sid, dur):
    css, body, tl = shots(sid, dur, [("s05-hero", 0, "site")], drift=0.01,
                          cam=[(1.4, 1300, 640, 1.25), (5.6, 1240, 400, 1.4), (8.2, 960, 540, 1, 0.8)],
                          marks=[dict(t=3.4, x=930, y=830, w=300, h=180, label="2 s, live median", color=SAFE, out=5.4)])
    sfx(9.0, "chime", 0.3)
    c2, b2, t2 = logo_card(f"{sid}x", dur, "Solvers, repaid in about 2 seconds, on the chain they choose.")
    body += f'\n        <div id="{sid}-card" style="position:absolute; inset:0; background:{BG}">\n{b2}\n        </div>'
    tl += f'\n    tl.fromTo("#{sid}-card", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.4, ease: "sine.inOut" }}, 9.0);\n' + t2.replace("0.30)", "9.30)").replace("1.10)", "10.10)")
    return css + c2, body, tl


def s11(sid, dur):
    css, body, tl = shots(sid, dur, [("s11-live", 0, "site")], drift=0.01,
                          cam=[(0.6, 330, 300, 1.6)],
                          marks=[dict(t=1.5, x=110, y=190, w=420, h=192, label="85 live orders", color=SAFE, below=True)])
    sfx(4.4, "chime", 0.35)
    c2, b2, t2 = logo_card(f"{sid}x", dur, "Being a solver should not take a million dollars.", foot="github.com/tomcode1000/float-reactive")
    body += f'\n        <div id="{sid}-card" style="position:absolute; inset:0; background:{BG}">\n{b2}\n        </div>'
    tl += f'\n    tl.fromTo("#{sid}-card", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.5, ease: "sine.inOut" }}, 4.4);\n' + t2.replace("0.30)", "4.70)").replace("1.10)", "5.50)")
    return css + c2, body, tl


# ---------------------------------------------------------------- the film, one builder per narration cue
SCENES = [
    s01,
    s02,
    s03,
    s04,
    s05,
    lambda sid, d: shots(sid, d, [("s06-how1", 0, "site"), ("s06-how2", 3.1, "site"), ("s06-how3", 6.2, "site"), ("s06-how4", 9.0, "site")],
                         cam=[(0.7, 560, 694, 1.4), (9.0, 900, 640, 1.12)],
                         chips=[(0.9, 3.0, "1 · the user locks money on Base", BASE), (3.2, 6.1, "2 · a solver pays them on Unichain", UNI),
                                (6.3, 8.9, "3 · Reactive sees the fill", LASNA), (9.1, d - 0.3, "4 · the solver is repaid where it spent", SAFE)]),
    lambda sid, d: shots(sid, d, [("s07-replay1", 0, "site"), ("s07-tx1-base", 2.1, "explorer"), ("s07-tx2-uni", 3.9, "explorer"), ("s07-tx3-lasna", 5.6, "site"), ("s07-replay4", 7.5, "site"), ("s07-replay6", 10.3, "site")], drift=0.006,
                         cam=[(0.5, 490, 450, 1.3, 1.0), (1.6, 960, 540, 1, 0.45), (7.8, 1500, 880, 1.6), (10.1, 490, 450, 1.35)],
                         marks=[dict(t=8.2, x=1610, y=945, w=200, h=95, label="Paid 2 s after fill", color=SAFE, out=10.25),
                                dict(t=10.9, x=145, y=582, w=690, h=56, label="Final: checked on both chains", color=SAFE)],
                         chips=[(2.2, 3.85, "Deposit · Base Sepolia", BASE), (4.0, 5.55, "Fill · Unichain Sepolia", UNI), (5.7, 7.45, "Decision · Reactive Lasna", LASNA)]),
    lambda sid, d: shots(sid, d, [("s08-race1", 0, "site"), ("s08-race2", 5.2, "site"), ("s08-race3", 9.8, "site")],
                         cam=[(1.0, 900, 700, 1.15)],
                         marks=[dict(t=10.2, x=130, y=520, w=220, h=150, label="45 orders", color=CAUTION, below=True),
                                dict(t=11.8, x=985, y=520, w=330, h=150, label="743 orders", color=LASNA, below=True)]),
    lambda sid, d: shots(sid, d, [("s09-final", 0, "site")], drift=0.006,
                         cam=[(2.6, 540, 460, 1.35), (10.6, 1360, 300, 1.6)],
                         marks=[dict(t=10.9, x=995, y=296, w=760, h=60, label="No checks: $7,191 lost", color=CAUTION, out=12.6),
                                dict(t=12.8, x=995, y=232, w=760, h=60, label="Float: $0 lost, 175 reorgs", color=SAFE)]),
    lambda sid, d: shots(sid, d, [("s10-solvers", 0, "site"), ("s10-github", 6.4, "site")], drift=0.008,
                         cam=[(0.8, 1300, 330, 1.45), (6.0, 960, 540, 1, 0.4)],
                         marks=[dict(t=2.2, x=1110, y=205, w=450, h=44, label="Standard ERC-7683 steps", color=LASNA, out=5.9, below=True)],
                         chips=[(6.7, 8.2, "github.com/tomcode1000/float-reactive", MIST), (8.3, d - 0.3, "9 contracts verified · 97 tests · audit", SAFE)]),
    s11,
]
assert len(SCENES) == len(CUES), (len(SCENES), len(CUES))

hosts = []
for i, build in enumerate(SCENES, start=1):
    sid = f"s{i:02d}"
    start, end = STARTS[i - 1], ENDS[i - 1]
    dur = round(end - start, 2)
    CUR["start"] = start
    if i > 1:
        sfx(0.0, "whoosh-short", 0.22)
    css, body, tl = build(sid, dur)
    (FILM / "compositions" / f"{sid}.html").write_text(wrap(sid, dur, css, body, tl), encoding="utf-8")
    hosts.append(f'      <div id="{sid}" data-composition-id="{sid}" data-composition-src="compositions/{sid}.html" data-start="{start}" data-duration="{dur}" data-track-index="{1 + (i % 2)}" data-track-kind="graphics" data-width="1920" data-height="1080" style="z-index: {i}"></div>')

SFX_TAGS = "\n".join(
    f'      <audio id="sfx{k}" class="clip" src="assets/sfx/{n}.mp3" data-start="{t}" data-duration="{SFX_LEN[n]}" data-track-index="{12 + k % 2}" data-volume="{v}"></audio>'
    for k, (t, n, v) in enumerate(sorted(SFX)))
index = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: {BG}; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{TOTAL}" data-width="1920" data-height="1080">
{chr(10).join(hosts)}
      <audio id="vo" class="clip" src="assets/narration.mp3" data-start="0" data-duration="{VO}" data-track-index="10" data-volume="1"></audio>
      <audio id="music" class="clip" src="assets/music-bed.mp3" data-start="0" data-duration="{TOTAL}" data-track-index="11" data-volume="1" data-fade-in="1.5" data-fade-out="3"></audio>
{SFX_TAGS}
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
"""
(FILM / "index.html").write_text(index, encoding="utf-8")
print(f"{len(SCENES)} scenes, {TOTAL}s, {len(SFX)} sounds")
