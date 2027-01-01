"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { LogoMark } from "../brand/logo.tsx";

/**
 * Landing hero: the heading, the scan form as the composer, and a crowd of walkers below it. Every few seconds a
 * walker is picked, a package label appears over them, a scan beam travels from the beacon under the form and the
 * label flips to a result. Adapted from the Floo "crowd hero" pattern to IIROS's content and palette.
 *
 * Everything animated is decorative and aria-hidden. Reduced motion (and automated browsers) get one still frame.
 */

type Tone = "advisory" | "suspicious" | "clear" | "plain";
type Story = { pkg: string; line: string; result: string; tone: Tone; note: string };

// Invented package names: the hero illustrates the flow and must never accuse a real package.
const STORIES: Story[] = [
  { pkg: "acme-fetch 1.8.4", line: "Comparing acme-fetch 1.8.4 with 1.8.3", result: "Suspicious", tone: "suspicious", note: "Publisher changed" },
  { pkg: "acme-logger 3.2.0", line: "Checking advisories for acme-logger 3.2.0", result: "No signals", tone: "clear", note: "Same source, same publisher" },
  { pkg: "acme-yaml 0.9.1", line: "Looking up acme-yaml 0.9.1 in OSV", result: "Advisory", tone: "advisory", note: "Known advisory, high" },
  { pkg: "acme-cli 5.0.0", line: "Comparing acme-cli 5.0.0 with 4.9.2", result: "Suspicious", tone: "suspicious", note: "New install script" },
  { pkg: "acme-dates 2.4.7", line: "Matching acme-dates 2.4.7 to its source tag", result: "No signals", tone: "clear", note: "Tag matches the release" },
  { pkg: "acme-queue 1.0.3", line: "Reading acme-queue 1.0.3 release history", result: "Incomplete", tone: "plain", note: "No source repository listed" },
];

const WALKERS = Array.from({ length: 20 }, (_, i) => `/crowd/walker-${String(i + 1).padStart(2, "0")}.svg`);

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" d="M12 5v9M12 19v.01"/></svg>';

type Walker = {
  el: HTMLDivElement; pe: HTMLDivElement; hp: HTMLDivElement; img: HTMLDivElement; ok: HTMLElement;
  t: number; depth: number; w: number; h: number; dir: number; speed: number; x: number; v: number;
  state: "walk" | "locked" | "read"; reached: boolean; ph: number; f: number; bob: number; px: number;
};
type Tip = {
  tip: HTMLDivElement; box: HTMLDivElement; p: Walker | null; d: Story;
  t0: number; st: number; ly: number; hx: number; ty: number;
};

export function CrowdHero({ children, composer, paused = false }: { children: ReactNode; composer: ReactNode; paused?: boolean }) {
  const root = useRef<HTMLElement>(null);
  const film = useRef<HTMLVideoElement>(null);

  // The waves film plays only with motion allowed and while the landing is on screen; otherwise its poster stays.
  useEffect(() => {
    const video = film.current;
    if (!video || paused || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    video.muted = true;
    void video.play().catch(() => {});
    return () => video.pause();
  }, [paused]);

  useEffect(() => {
    const h = root.current;
    if (!h || paused) return;
    const $ = <T extends Element>(s: string) => h.querySelector<T>(s)!;
    const still = !!navigator.webdriver || matchMedia("(prefers-reduced-motion: reduce)").matches;

    let seed = still ? 11 : Math.random() * 1e9 | 0;
    const rnd = () => {
      seed = seed + 1831565813 | 0;
      let n = Math.imul(seed ^ seed >>> 15, 1 | seed);
      n = n + Math.imul(n ^ n >>> 7, 61 | n) ^ n;
      return ((n ^ n >>> 14) >>> 0) / 4294967296;
    };
    const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const canvas = $<HTMLCanvasElement>(".ch-fx");
    const ctx = canvas.getContext("2d");
    const crowd = $<HTMLDivElement>(".ch-crowd");
    const composerBox = $<HTMLDivElement>(".ch-composer");
    const beacon = $<HTMLDivElement>(".ch-beacon");
    const tile = $<HTMLDivElement>(".ch-btile");
    const cbox = $<HTMLDivElement>(".ch-cbox");
    const clab = $<HTMLSpanElement>(".ch-cbox .ch-lab");
    const ctxt = $<HTMLSpanElement>(".ch-cbox .ch-txt");
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const ac = getComputedStyle(h).getPropertyValue("--ch-ac").trim() || "255,143,154";
    const solid = `rgb(${ac})`;
    const alpha = (a: number) => `rgba(${ac},${a})`;

    // Geometry is measured, not hardcoded, because the composer changes height with its mode and the page width.
    let w = 0, lt = 0, k = 1, crowdTop = 0, crowdH = 1, originY = 0, floor = 0;
    let redraw = () => {};
    const size = () => {
      w = h.clientWidth; lt = h.clientHeight;
      crowdTop = crowd.offsetTop; crowdH = crowd.clientHeight || 1;
      // Walkers scale with the narrower of the stage width and the crowd's height.
      k = Math.min(1, Math.max(0.45, Math.min(w / 1240, crowdH / 330)));
      originY = beacon.offsetTop + beacon.offsetHeight / 2;
      // The highest a label's lower edge may go, so the form never covers it.
      floor = composerBox.offsetTop + composerBox.offsetHeight + 46;
      canvas.width = w * dpr; canvas.height = lt * dpr;
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(h);
    observer.observe(composerBox);

    const fade = (p: Walker) =>
      `blur(${Math.max(0, (74 - p.t) * 0.045).toFixed(2)}px) brightness(${(0.38 + 0.42 * p.depth).toFixed(2)}) saturate(${(0.5 + 0.5 * p.depth).toFixed(2)})`;
    function place(p: Walker, anywhere: boolean) {
      p.t = 31 + rnd() * 54; p.depth = (p.t - 31) / 54;
      p.w = (146 + (p.t - 31.8) * 2.62) * k; p.h = p.w * 1.35;
      p.dir = rnd() < 0.5 ? 1 : -1; p.speed = 108 / (12 + rnd() * 26);
      p.x = anywhere ? -4 + rnd() * 108 : p.dir > 0 ? -10 : 110;
      p.v = 1; p.state = "walk"; p.reached = false; p.ph = rnd() * 6.283; p.f = 1.5 + p.speed * 0.22; p.bob = 0;
      p.px = p.x / 100 * w;
      p.el.className = "ch-pw";
      p.el.style.cssText = `top:${p.t.toFixed(2)}%;width:${p.w.toFixed(1)}px;height:${p.h.toFixed(1)}px;z-index:${p.t | 0}`;
      p.img.style.backgroundImage = `url("${WALKERS[rnd() * WALKERS.length | 0]}")`;
      p.img.style.filter = fade(p);
      p.img.style.transform = `scaleX(${p.dir})`;
    }

    crowd.replaceChildren();
    const people: Walker[] = [];
    const count = w < 700 ? 22 : 42;
    for (let i = 0; i < count; i++) {
      const el = document.createElement("div");
      el.innerHTML = '<div class="ch-pe"><div class="ch-hp"><div class="ch-img"></div><i class="ch-ok"></i></div></div>';
      crowd.appendChild(el);
      const pe = el.firstChild as HTMLDivElement;
      const p = { el, pe, hp: pe.firstChild as HTMLDivElement, img: el.querySelector<HTMLDivElement>(".ch-img")!,
        ok: el.querySelector<HTMLElement>(".ch-ok")! } as Walker;
      place(p, true);
      people.push(p);
    }
    const head = (p: Walker): [number, number] => [p.px, crowdTop + crowdH * p.t / 100 - p.h / 2 + p.h * 0.3 + p.bob];

    const lanes = w < 520 ? 1 : w < 900 ? 2 : 3;
    const tips: Tip[] = Array.from({ length: lanes }, () => {
      const tip = document.createElement("div");
      tip.className = "ch-tip";
      tip.setAttribute("aria-hidden", "true");
      tip.innerHTML = '<div class="ch-cen"><div class="ch-tbox"></div></div>';
      h.appendChild(tip);
      return { tip, box: tip.querySelector<HTMLDivElement>(".ch-tbox")!, p: null, d: STORIES[0], t0: 0, st: 0, ly: 0, hx: 0, ty: 0 };
    });

    const spring = "cubic-bezier(0.3, 1.6, 0.5, 1)";
    const pop = (el: HTMLElement, show: boolean) => {
      el.style.transform = `scale(${show ? 1 : 0})`;
      el.style.opacity = show ? "1" : "0";
      if (!still) el.animate(show ? [{ transform: "scale(0)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }]
        : [{ transform: "scale(1)", opacity: 1 }, { transform: "scale(0)", opacity: 0 }],
        { duration: show ? 420 : 200, easing: show ? spring : "ease-in" });
    };
    const label = (box: HTMLElement, tag: string, tone: Tone, text: string, reply: boolean) => {
      box.className = reply ? "ch-tbox ch-reply" : "ch-tbox";
      const chip = document.createElement("span");
      chip.className = "ch-tg";
      chip.dataset.tone = tone;
      chip.textContent = tag;
      box.replaceChildren(chip, document.createTextNode(text));
    };
    const flip = (tip: Tip) => {
      const set = () => label(tip.box, tip.d.result, tip.d.tone, tip.d.note, true);
      if (still) return set();
      tip.box.animate([{ transform: "rotateX(0)" }, { transform: "rotateX(90deg)" }], { duration: 140, easing: "ease-in" })
        .finished.then(() => {
          set();
          tip.box.animate([{ transform: "rotateX(-90deg)" }, { transform: "rotateX(0)" }], { duration: 320, easing: spring });
        }, () => {});
    };
    const hop = (p: Walker) => {
      if (!still) p.hp.animate([{ transform: "none" }, { transform: "translateY(-26px) scale(1.06)" }, { transform: "none" }],
        { duration: 600, easing: "cubic-bezier(0.3, 0, 0.3, 1)" });
    };
    const bump = (s: number) => {
      if (!still) tile.animate([{ transform: "scale(1)" }, { transform: `scale(${s})` }, { transform: "scale(1)" }],
        { duration: 450, easing: "cubic-bezier(0.3, 0, 0.2, 1)" });
    };

    let side = 1, next = 0, due = 0.6;
    let typing: { d: Story; t0: number; n: number } | null = null;
    function pick() {
      const taken = tips.filter(t => t.p).map(t => t.p!.px);
      const mid = w / 2;
      const fits = (p: Walker) => {
        if (p.state !== "walk" || p.reached || p.t < 47) return false;
        const ahead = p.px + p.dir * p.speed / 100 * w * 2.4;
        return p.px > w * 0.13 && p.px < w * 0.87 && ahead > w * 0.1 && ahead < w * 0.9 &&
          Math.abs(p.px - mid) > 120 * k && taken.every(x => Math.abs(x - p.px) > 400 * k);
      };
      let options = people.filter(fits);
      const preferred = options.filter(p => (p.px - mid) * side > 0);
      if (preferred.length) options = preferred;
      if (!options.length) return null;
      side = -side;
      return options[rnd() * options.length | 0];
    }
    function start(now: number) {
      const tip = tips.find(t => !t.p);
      if (!tip) { due = now + 0.2; return; }
      const p = pick();
      if (!p) { due = now + 0.3; return; }
      Object.assign(tip, { p, d: STORIES[next++ % STORIES.length], t0: now, st: 0, ly: 0 });
      due = now + 2.4;
      p.state = "locked";
      p.el.style.zIndex = "200";
      p.img.style.filter = "none";
      p.img.style.transform = `scaleX(${p.dir}) scale(1.07)`;
    }

    // A small package box rides the beam.
    function parcel(x: number, y: number, angle: number, scale: number) {
      if (!ctx) return;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(angle); ctx.scale(scale, scale);
      ctx.setLineDash([]);
      ctx.shadowColor = alpha(0.55); ctx.shadowBlur = 16;
      ctx.fillStyle = "#1f090d"; ctx.strokeStyle = solid; ctx.lineWidth = 2; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.roundRect(-13, -11, 26, 22, 4); ctx.fill();
      ctx.shadowBlur = 0; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-13, -3); ctx.lineTo(13, -3); ctx.moveTo(0, -11); ctx.lineTo(0, 11); ctx.stroke();
      ctx.restore();
    }

    function beam(tip: Tip, age: number, now: number, tx: number, ty: number) {
      if (!ctx) return;
      const p = tip.p!;
      const o: [number, number] = [w / 2, originY];
      const c: [number, number] = [(o[0] + tx) / 2, Math.min(originY, ty) - (26 + Math.abs(tx - o[0]) * 0.07)];
      const at = (s: number): [number, number] => {
        const r = 1 - s;
        return [r * r * o[0] + 2 * r * s * c[0] + s * s * tx, r * r * o[1] + 2 * r * s * c[1] + s * s * ty];
      };
      const seg = (a: number, b: number, n: number) => {
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
          const q = at(a + (b - a) * i / n);
          if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
        }
        ctx.stroke();
      };
      ctx.strokeStyle = solid; ctx.lineCap = "round";
      if (age < 3.75) {
        // Targeting ring around the picked walker.
        const r = p.w * 0.27, grow = Math.min(1, age / 0.5), e = 1 - Math.pow(1 - grow, 3);
        ctx.save();
        ctx.translate(tx, ty); ctx.rotate(now * 1.2);
        ctx.globalAlpha = 0.9 * grow; ctx.lineWidth = 2; ctx.setLineDash([r * 0.5, r * 0.285]);
        ctx.beginPath(); ctx.arc(0, 0, r * (2.2 - 1.2 * e), 0, 6.2832); ctx.stroke();
        ctx.restore();
      }
      if (age < 6.2) {
        ctx.save();
        ctx.lineWidth = 1.2;
        if (age < 3.75) {
          ctx.globalAlpha = 0.55; ctx.setLineDash([3, 6]); ctx.lineDashOffset = -now * 24;
          seg(0, Math.min(1, age / 0.6), 28);
        } else {
          ctx.globalAlpha = 0.35 * Math.min(1, (6.2 - age) / 0.4);
          seg(0, 1, 28);
        }
        ctx.restore();
      }
      if (age >= 2.9 && age < 3.75) {
        // The comet travels out to the walker.
        const s = ease((age - 2.9) / 0.85);
        ctx.save();
        ctx.shadowColor = alpha(0.8); ctx.shadowBlur = 14;
        for (let i = 0; i < 14; i++) {
          const a = s - 0.46 * i / 14, b = s - 0.46 * (i + 1) / 14;
          if (a <= 0) break;
          const f = 1 - i / 14;
          ctx.globalAlpha = f * 0.22; ctx.lineWidth = 16 * f; seg(Math.max(0, b), a, 3);
          ctx.globalAlpha = f * 0.95; ctx.lineWidth = 6 * f + 1; seg(Math.max(0, b), a, 3);
        }
        ctx.restore();
        const q = at(s), q2 = at(Math.min(1, s + 0.02)), dx = q2[0] - q[0];
        parcel(q[0], q[1], Math.atan2(q2[1] - q[1], Math.abs(dx) || 1e-6) * (dx >= 0 ? 1 : -1) * 0.6, Math.min(1, (age - 2.9) / 0.15));
      }
      if (age >= 3.75 && age < 4.4) {
        // Arrival burst.
        const s = (age - 3.75) / 0.65, e = 1 - Math.pow(1 - s, 3);
        ctx.save();
        ctx.globalAlpha = 1 - s; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(tx, ty, p.w * 0.2 + e * p.w * 0.32, 0, 6.2832); ctx.stroke();
        ctx.lineWidth = 2;
        for (let i = 0; i < 10; i++) {
          const a = i / 10 * 6.2832 + tip.t0, r0 = p.w * 0.3 + e * p.w * 0.22, r1 = r0 + 12 * (1 - s);
          ctx.beginPath(); ctx.moveTo(tx + Math.cos(a) * r0, ty + Math.sin(a) * r0); ctx.lineTo(tx + Math.cos(a) * r1, ty + Math.sin(a) * r1); ctx.stroke();
        }
        ctx.restore();
      }
      if (age >= 5.3 && age < 6) {
        // The result returns to the beacon.
        const s = 1 - ease((age - 5.3) / 0.7);
        ctx.save();
        for (let i = 0; i < 8; i++) {
          const a = s + 0.22 * i / 8, b = s + 0.22 * (i + 1) / 8;
          if (a >= 1) break;
          ctx.globalAlpha = (1 - i / 8) * 0.7; ctx.lineWidth = 3 * (1 - i / 10); seg(a, Math.min(1, b), 3);
        }
        const q = at(s);
        ctx.globalAlpha = 1; ctx.shadowColor = alpha(0.8); ctx.shadowBlur = 12; ctx.fillStyle = solid;
        ctx.beginPath(); ctx.arc(q[0], q[1], 6, 0, 6.2832); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(q[0], q[1], 2.4, 0, 6.2832); ctx.fill();
        ctx.restore();
      }
    }

    let lean = 0, aim = 0;
    const onMove = (e: PointerEvent) => { aim = (e.clientX - h.getBoundingClientRect().left) / w - 0.5; };
    addEventListener("pointermove", onMove);

    function tick(now: number, dt: number, draw: boolean) {
      lean += (aim - lean) * Math.min(1, dt * 4);
      for (const p of people) {
        const target = p.state === "walk" ? 1 : p.state === "locked" ? 0.45 : 0;
        p.v += (target - p.v) * Math.min(1, dt * 5);
        p.x += p.dir * p.speed * p.v * dt;
        if ((p.x > 111 || p.x < -11) && p.state === "walk") place(p, false);
        const swing = Math.sin(now * Math.PI * p.f + p.ph);
        p.bob = -Math.abs(swing) * (1.5 + 2.5 * p.depth) * p.v;
        p.px = p.x / 100 * w - lean * p.depth * w * 0.02;
        if (draw) p.pe.style.transform =
          `translate3d(${(p.px - p.w / 2).toFixed(1)}px,${(-p.h / 2 + p.bob).toFixed(1)}px,0) rotate(${(swing * 0.7 * p.v).toFixed(2)}deg)`;
      }
      if (now >= due) start(now);
      if (draw) ctx?.clearRect(0, 0, w, lt);
      for (const tip of tips) {
        if (!tip.p) continue;
        const age = now - tip.t0, p = tip.p, d = tip.d;
        if (tip.st < 1 && age >= 0.9) { tip.st = 1; label(tip.box, "Checking", "plain", d.pkg, false); pop(tip.box, true); }
        if (tip.st < 2 && age >= 1.8) { tip.st = 2; typing = { d, t0: now, n: -1 }; clab.textContent = "scan"; ctxt.textContent = ""; pop(cbox, true); }
        if (tip.st < 3 && age >= 2.9) { tip.st = 3; if (typing?.d === d) { pop(cbox, false); typing = null; } bump(1.16); }
        if (tip.st < 4 && age >= 3.75) {
          tip.st = 4; p.state = "read"; p.reached = true;
          p.img.style.filter = `drop-shadow(0 0 14px ${alpha(0.6)})`;
          hop(p);
        }
        if (tip.st < 5 && age >= 4.45) { tip.st = 5; flip(tip); }
        if (tip.st < 6 && age >= 6) {
          tip.st = 6; bump(1.1);
          p.ok.innerHTML = d.tone === "clear" ? CHECK : MARK;
          p.ok.dataset.tone = d.tone;
          p.el.classList.add("ch-done");
        }
        if (tip.st < 7 && age >= 6.7) {
          tip.st = 7; pop(tip.box, false);
          p.state = "walk"; p.el.style.zIndex = String(p.t | 0);
          p.img.style.transform = `scaleX(${p.dir})`;
          p.img.style.filter = `drop-shadow(0 0 8px ${alpha(0.45)})`;
        }
        if (age >= 7.1) { tip.p = null; continue; }
        if (draw) {
          const [hx, hy] = head(p);
          tip.hx = hx; tip.ty = Math.max(floor, hy - p.h * 0.21 - 14);
          let lift = 0;
          for (const other of tips)
            if (other !== tip && other.p && other.t0 < tip.t0 && Math.abs(other.hx - hx) < 350 * k && Math.abs(other.ty - tip.ty) < 46) lift = tip.ty - 46 < floor ? 46 : -46;
          tip.ly += (lift - tip.ly) * Math.min(1, dt * 8);
          tip.tip.style.transform = `translate(${hx.toFixed(1)}px,${(tip.ty + tip.ly).toFixed(1)}px)`;
          // Keep the label inside the stage on narrow screens; the arrow still points at the walker.
          const half = tip.box.offsetWidth / 2 + 8;
          const shift = half * 2 >= w ? w / 2 - hx : Math.min(Math.max(hx, half), w - half) - hx;
          tip.tip.style.setProperty("--shift", shift.toFixed(1) + "px");
          beam(tip, age, now, hx, hy);
        }
      }
      if (typing) {
        const line = typing.d.line, n = Math.ceil(Math.min(1, (now - typing.t0) / 0.8) * line.length);
        if (n !== typing.n) { typing.n = n; ctxt.textContent = line.slice(0, n); }
      }
    }

    let frame = 0;
    if (still) {
      // Run the simulation ahead to a moment with two labels up and a beam in flight, then draw that one frame.
      let i = 0;
      for (; i < 1500; i++) {
        tick(i / 60, 1 / 60, false);
        if (i > 420 && tips.filter(t => t.p).length > 1 && tips.some(t => t.p && i / 60 - t.t0 > 3.32 && i / 60 - t.t0 < 3.4)) break;
      }
      redraw = () => tick(i / 60, 0, true);
      redraw();
      h.dataset.still = "";
    } else {
      let last = performance.now(), clock = 0;
      const loop = (time: number) => {
        const dt = Math.min(0.25, Math.max(0, (time - last) / 1000));
        last = time; clock += dt;
        tick(clock, dt, true);
        frame = requestAnimationFrame(loop);
      };
      loop(last);
    }

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      removeEventListener("pointermove", onMove);
      tips.forEach(t => t.tip.remove());
      crowd.replaceChildren();
      delete h.dataset.still;
    };
  }, [paused]);

  return (
    <section ref={root} className="crowd-hero">
      <div className="ch-bg" aria-hidden="true">
        <video ref={film} className="ch-video" poster="/video/iiros-hero-waves-poster.jpg" preload="none"
          muted loop playsInline tabIndex={-1} disablePictureInPicture>
          <source src="/video/iiros-hero-waves.mp4" type="video/mp4" />
        </video>
        <div className="ch-dome" />
        <svg className="ch-grain">
          <filter id="ch-noise">
            <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves={2} stitchTiles="stitch" />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#ch-noise)" />
        </svg>
      </div>
      <div className="ch-copy">
        {children}
      </div>
      <div className="ch-composer">{composer}</div>
      <div className="ch-beacon" aria-hidden="true"><div className="ch-btile"><LogoMark /></div></div>
      <div className="ch-compose" aria-hidden="true">
        <div className="ch-cen"><div className="ch-cbox"><span className="ch-lab" /><span className="ch-txt" /><i className="ch-caret" /></div></div>
      </div>
      <div className="ch-crowd" aria-hidden="true" />
      <canvas className="ch-fx" aria-hidden="true" />
    </section>
  );
}
