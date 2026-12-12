// The garden: a canvas flower bed that visitors can plant in.
//
// State lives in localStorage under STORAGE_KEY and only in this browser.
// Plant ages come from wall-clock time (plus any "grow faster" offset), so a
// plant that was mid-growth when you left is grown when you come back, and
// a mature plant never restarts.
//
// The bed holds MAX_PLANTS. Planting one more makes the oldest plant wilt and
// fade away (it is dropped from storage straight away, so it won't come back).

import { generatePlant, familyForSeed, FAMILIES, FAMILY_NAMES } from './plant.js';
import { drawPlant, plantBounds } from './draw.js';
import { INK, darken } from './palette.js';
import { Rng, randomSeed, seedToString, seedFromString } from './rng.js';

const STORAGE_KEY = 'vapide.garden.v1';
const MAX_PLANTS = 14;
const WILT_MS = 5200; // how long the oldest plant takes to wilt and fade when the bed is full
const FAST = 6;

// A starter bed: hand-picked seeds. Most are already grown; two are just
// starting so a first-time visitor sees something happen.
const STARTERS = [
  { s: 0x5a17c3e1, f: 'bell', x: 0.1, d: 0.55, grown: true },
  { s: 0x0badf00d, f: 'rose', x: 0.25, d: 0.15, grown: true },
  { s: 0x1d2e3f40, f: 'wild', x: 0.42, d: 0.7, grown: true },
  { s: 0x7e57ab1e, f: 'aster', x: 0.58, d: 0.25, grown: false, delay: 0.5 },
  { s: 0x2bad1dea, f: 'bell', x: 0.74, d: 0.6, grown: true },
  { s: 0x6a4d3c2b, f: 'aster', x: 0.88, d: 0.1, grown: false, delay: 3 },
];

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw);
    if (!st || st.v !== 1 || !Array.isArray(st.plants)) return null;
    return st.plants.filter((p) => Number.isFinite(p.s) && FAMILIES.includes(p.f) && Number.isFinite(p.x) && Number.isFinite(p.t));
  } catch { return null; }
}

export function parsePlantParam(value) {
  // "<seed base36>.<family>" e.g. "1x9k2qa.rose"
  if (!value) return null;
  const [seedStr, fam] = String(value).split('.');
  const s = seedFromString(seedStr);
  if (s === null) return null;
  return { s, f: FAMILIES.includes(fam) ? fam : familyForSeed(s) };
}

export class Garden {
  constructor(root, opts = {}) {
    this.root = root;
    this.canvas = root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.status = root.querySelector('[data-garden-status]');
    this.opts = opts;
    this.records = [];
    this.selected = -1;
    this.speed = 1;
    this.visible = true;
    this.running = false;
    this.last = 0;
    this.time = 0;
    this.storageOk = true;
    this.fromStorage = false;
    this.sway = !reducedMotion();
    this.cache = new Map();

    const saved = loadState();
    const now = Date.now();
    if (saved && saved.length) {
      this.fromStorage = true;
      for (const p of saved) this.add(p, false);
    } else {
      for (const st of STARTERS) {
        const plant = this.plantFor(st.s, st.f);
        const t = st.grown || reducedMotion() ? now - (plant.maturity + 5) * 1000 : now + (st.delay ?? 0) * 1000;
        this.add({ s: st.s, f: st.f, x: st.x, d: st.d, t, o: 0 }, false);
      }
    }
    if (!this.fromStorage) this.save();
    const shared = parsePlantParam(new URLSearchParams(location.search).get('plant'));

    this.bind();
    this.resize();
    if (shared) this.plant({ ...shared, shared: true });
    else this.announce();
    this.kick();
  }

  plantFor(seed, family) {
    const key = seed + '.' + family;
    let p = this.cache.get(key);
    if (!p) {
      p = generatePlant(seed, family);
      p.bounds = plantBounds(p);
      this.cache.set(key, p);
    }
    return p;
  }

  add(rec, save = true) {
    const plant = this.plantFor(rec.s, rec.f);
    this.records.push({ ...rec, o: rec.o ?? 0, plant });
    this.records.sort((a, b) => b.d - a.d); // back rows first
    if (save) this.save();
  }

  age(rec, now = Date.now()) {
    return Math.max(0, (now - rec.t) / 1000 + rec.o);
  }

  save() {
    try {
      const plants = this.living().map(({ s, f, x, d, t, o }) => ({ s, f, x, d, t, o: Math.round(o * 10) / 10 }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, plants }));
      this.storageOk = true;
    } catch { this.storageOk = false; }
  }

  // ---------------------------------------------------------- actions

  plant({ s, f, x, shared } = {}) {
    const seed = s ?? randomSeed();
    const family = f && FAMILIES.includes(f) ? f : familyForSeed(seed);
    let pos = x;
    if (pos === undefined) pos = this.freeSpot(seed);
    const rng = new Rng(seed ^ 0x51ed);
    const rec = { s: seed, f: family, x: pos, d: rng.range(0, 0.75), t: Date.now(), o: 0 };
    if (reducedMotion() && this.speed === 1 && !this.opts.forceGrow) rec.o = this.plantFor(seed, family).maturity + 1;
    let removed = null;
    const living = this.living();
    if (living.length >= MAX_PLANTS) {
      const oldest = living.reduce((m, r) => (r.t < m.t ? r : m), living[0]);
      if (this.records[this.selected] === oldest) this.selected = -1;
      if (reducedMotion()) this.drop(oldest);
      else oldest.wiltAt = Date.now();
      removed = oldest;
    }
    this.add(rec);
    this.selected = this.records.indexOf(this.records.find((r) => r.t === rec.t && r.s === rec.s));
    this.announce(shared ? 'shared' : 'planted', removed);
    this.kick();
    return rec;
  }

  freeSpot(seed) {
    // choose the widest gap between existing plants
    const xs = this.records.map((r) => r.x).sort((a, b) => a - b);
    const pts = [0.03, ...xs, 0.97];
    let best = 0.5, gap = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const g = pts[i + 1] - pts[i];
      if (g > gap) { gap = g; best = (pts[i] + pts[i + 1]) / 2; }
    }
    const jitter = (new Rng(seed).float() - 0.5) * Math.min(0.06, gap * 0.4);
    return Math.min(0.97, Math.max(0.03, best + jitter));
  }

  living() { return this.records.filter((r) => !r.wiltAt); }

  // take a record out, keeping the selection pointing at the same plant
  drop(rec) {
    const i = this.records.indexOf(rec);
    if (i < 0) return;
    this.records.splice(i, 1);
    if (this.selected === i) this.selected = -1;
    else if (this.selected > i) this.selected--;
  }

  wilting() { return this.records.some((r) => r.wiltAt); }

  finishAll() {
    const now = Date.now();
    for (const r of this.living()) {
      const a = this.age(r, now);
      if (a < r.plant.maturity) r.o += r.plant.maturity - a + 0.1;
    }
    this.save();
    this.announce('finished');
    this.kick();
  }

  setSpeed(fast) {
    this.speed = fast ? FAST : 1;
    this.kick();
  }

  remove(i = this.selected) {
    if (i < 0 || i >= this.records.length) return;
    this.records.splice(i, 1);
    this.selected = -1;
    this.save();
    this.announce('removed');
    this.kick();
  }

  clear() {
    this.records = [];
    this.selected = -1;
    this.save();
    this.announce('cleared');
    this.kick();
  }

  growing(now = Date.now()) {
    return this.records.some((r) => !r.wiltAt && this.age(r, now) < r.plant.maturity);
  }

  linkFor(rec) {
    const u = new URL(location.href);
    u.hash = '';
    u.search = '';
    u.searchParams.set('plant', seedToString(rec.s) + '.' + rec.f);
    return u.toString() + '#garden';
  }

  // ---------------------------------------------------------- layout

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.dpr = dpr;
    this.ceil = this.opts.ceiling?.(r) ?? null;  // canvas y no plant may grow past
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.draw();
  }

  plot() {
    const [a, b] = this.opts.plot ? this.opts.plot(this.w) : [0.03, 0.97];
    return [a * this.w, b * this.w];
  }

  place(rec) {
    const ground = this.groundY();
    const base = Math.min(2.2, Math.max(0.95, this.h / (this.w < 700 ? 300 : 350)));
    let scale = base * (1 - 0.3 * rec.d);
    const [l, r] = this.plot();
    const y = ground - 4 - rec.d * Math.min(40, this.h * 0.07);
    const top = rec.plant.bounds.minY;
    if (this.ceil != null && top < 0) scale = Math.min(scale, Math.max(0.3, (y - this.ceil) / -top));
    return { x: l + rec.x * (r - l), y, scale };
  }

  groundY() { return this.h - Math.min(34, this.h * 0.1); }

  hit(cx, cy) {
    let best = -1, bestD = Infinity;
    for (let i = this.records.length - 1; i >= 0; i--) {
      const rec = this.records[i];
      if (rec.wiltAt) continue;
      const { x, y, scale } = this.place(rec);
      const b = rec.plant.bounds;
      if (cx >= x + b.minX * scale && cx <= x + b.maxX * scale && cy >= y + b.minY * scale && cy <= y + b.maxY * scale + 8) {
        const d = Math.abs(cx - x) + rec.d * 30;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return best;
  }

  // ---------------------------------------------------------- loop

  kick() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  frame(t) {
    const dt = Math.min(0.1, (t - this.last) / 1000);
    const now = Date.now();
    for (const r of this.records.filter((r) => r.wiltAt && now - r.wiltAt >= WILT_MS)) this.drop(r);
    const growing = this.growing(now);
    const busy = growing || this.wilting();
    const animate = this.visible && !document.hidden && (busy || this.sway);
    if (!animate) { this.running = false; this.draw(); return; }
    // when only swaying, 30 fps is plenty
    if (!busy && t - this.last < 30) { requestAnimationFrame((tt) => this.frame(tt)); return; }
    this.last = t;
    this.time += dt;
    if (this.speed !== 1 && growing) {
      for (const r of this.living()) if (this.age(r, now) < r.plant.maturity) r.o += dt * (this.speed - 1);
      this._dirty = true;
    } else if (this._dirty) { this._dirty = false; this.save(); }
    this.draw(now);
    if (this._wasGrowing && !growing) this.announce('bloomed');
    this._wasGrowing = growing;
    requestAnimationFrame((tt) => this.frame(tt));
  }

  draw(now = Date.now()) {
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    this.drawGround();
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      const { x, y, scale } = this.place(rec);
      const age = this.age(rec, now);
      ctx.save();
      if (rec.wiltAt) {
        // wilting: drawn live (stems bow, petals brown) and faded out at the end
        const w = Math.min(1, (now - rec.wiltAt) / WILT_MS);
        const fade = Math.min(1, Math.max(0, (w - 0.5) / 0.5));
        ctx.globalAlpha = 1 - fade * fade * (3 - 2 * fade);
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, x * dpr, y * dpr);
        drawPlant(ctx, rec.plant, Math.min(age, rec.plant.maturity + 1), this.time, { px: scale, sway: this.sway, wilt: w });
      } else if (age >= rec.plant.maturity) {
        // Mature plants never change, so draw them once into a sprite and
        // sway the sprite with a small shear about the base.
        const sp = this.sprite(rec, scale);
        const k = this.sway ? 0.018 * Math.sin(this.time * 1.25 + rec.plant.stems[0].phase) : 0;
        ctx.setTransform(1, 0, k, 1, x * dpr, y * dpr);
        ctx.drawImage(sp.canvas, sp.ox, sp.oy, sp.w, sp.h);
      } else {
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, x * dpr, y * dpr);
        drawPlant(ctx, rec.plant, age, this.time, { px: scale, sway: this.sway });
      }
      ctx.restore();
      if (i === this.selected) this.drawMarker(x, this.groundY());
    }
  }

  sprite(rec, scale) {
    const key = scale.toFixed(4) + '@' + this.dpr;
    if (rec._sprite?.key === key) return rec._sprite;
    const b = rec.plant.bounds;
    const s = scale * this.dpr;
    const pad = 6;
    const w = Math.ceil((b.maxX - b.minX) * s) + pad * 2, h = Math.ceil((b.maxY - b.minY) * s) + pad * 2;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.setTransform(s, 0, 0, s, -b.minX * s + pad, -b.minY * s + pad);
    drawPlant(g, rec.plant, rec.plant.maturity + 1, 0, { px: scale, sway: false });
    rec._sprite = { key, canvas: c, ox: b.minX * s - pad, oy: b.minY * s - pad, w, h };
    return rec._sprite;
  }

  drawGround() {
    const { ctx, w } = this;
    const y = this.groundY();
    ctx.save();
    ctx.fillStyle = this.opts.soil ?? '#c8ead9';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15;
    const p = new Path2D();
    p.moveTo(0, y + 2);
    const n = Math.ceil(w / 40);
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * w;
      p.lineTo(x, y + Math.sin(i * 1.7) * 1.6 + Math.sin(i * 0.43) * 2.4);
    }
    p.lineTo(w, this.h + 2);
    p.lineTo(0, this.h + 2);
    p.closePath();
    ctx.fill(p);
    ctx.stroke(p);
    // pebbles: fixed pattern so it doesn't flicker
    ctx.fillStyle = darken(this.opts.soil ?? '#c8ead9', 0.25);
    const r = new Rng(7);
    for (let i = 0; i < w / 18; i++) {
      const px = r.float() * w, py = y + 8 + r.float() * (this.h - y - 10);
      ctx.beginPath(); ctx.ellipse(px, py, 1.6 + r.float() * 1.8, 1 + r.float(), 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  drawMarker(x, y) {
    const { ctx } = this;
    ctx.save();
    ctx.fillStyle = '#ffd445';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(x, y + 6); ctx.lineTo(x - 7, y + 17); ctx.lineTo(x + 7, y + 17); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------- UI

  announce(event, removed) {
    if (!this.status) return;
    const n = this.living().length;
    const sel = this.records[this.selected];
    const parts = [];
    if (sel) {
      const name = FAMILY_NAMES[sel.f];
      const grown = this.age(sel) >= sel.plant.maturity;
      parts.push(`<span>${event === 'shared' ? 'Planted from a link: ' : ''}${name[0].toUpperCase() + name.slice(1)}, seed <code>${seedToString(sel.s)}</code>${grown ? '' : ', growing'}.</span>`);
      parts.push(`<button type="button" data-garden-act="copy">copy link</button>`);
      parts.push(`<button type="button" data-garden-act="remove">pull it up</button>`);
    } else {
      parts.push(`<span>${n} ${n === 1 ? 'plant' : 'plants'}${this.storageOk ? ', saved in this browser only' : ' (this browser is not letting the page save them)'}.</span>`);
      if (n) parts.push(`<button type="button" data-garden-act="clear">clear the bed</button>`);
    }
    if (removed) parts.push(`<span>The oldest plant ${reducedMotion() ? 'made' : 'is wilting to make'} room.</span>`);
    this.status.innerHTML = parts.join(' ');
  }

  bind() {
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.canvas);
    const io = new IntersectionObserver((entries) => {
      this.visible = entries[0].isIntersecting;
      if (this.visible) this.kick();
    });
    io.observe(this.canvas);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.kick(); });
    const mq = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    mq?.addEventListener?.('change', () => { this.sway = !mq.matches; this.kick(); });

    this.canvas.addEventListener('click', (e) => {
      const box = this.canvas.getBoundingClientRect();
      const cx = e.clientX - box.left, cy = e.clientY - box.top;
      const i = this.hit(cx, cy);
      if (i >= 0) {
        this.selected = this.selected === i ? -1 : i;
        this.announce();
        this.draw();
        return;
      }
      const [l, r] = this.plot();
      if (cy > this.groundY() - 30 && cx >= l && cx <= r) {
        const x = Math.min(1, Math.max(0, (cx - l) / (r - l)));
        this.plant({ x, f: this.family() });
      } else if (this.selected >= 0) {
        this.selected = -1; this.announce(); this.draw();
      }
    });
    this.canvas.addEventListener('keydown', (e) => {
      const order = this.records.map((r, i) => [r.x, i, r.wiltAt]).filter((a) => !a[2]).sort((a, b) => a[0] - b[0]).map((a) => a[1]);
      const n = order.length;
      if (!n && e.key !== 'Enter' && e.key !== ' ') return;
      const pos = order.indexOf(this.selected);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = pos < 0 ? 0 : (pos + (e.key === 'ArrowRight' ? 1 : -1) + n) % n;
        this.selected = order[next];
      } else if (e.key === 'Escape') this.selected = -1;
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(); return; }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.plant({ f: this.family() }); return; }
      else return;
      this.announce();
      this.draw();
    });

    this.root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-garden-act]');
      if (!b) return;
      const act = b.dataset.gardenAct;
      if (act === 'plant') this.plant({ f: this.family() });
      if (act === 'fast') { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); this.setSpeed(on); }
      if (act === 'finish') this.finishAll();
      if (act === 'clear') this.clear();
      if (act === 'remove') this.remove();
      if (act === 'copy') {
        const rec = this.records[this.selected];
        if (!rec) return;
        const link = this.linkFor(rec);
        try { await navigator.clipboard.writeText(link); b.textContent = 'copied'; }
        catch { prompt('Link to this plant:', link); }
      }
    });
  }

  family() {
    const sel = this.root.querySelector('[data-garden-family]');
    return sel && FAMILIES.includes(sel.value) ? sel.value : undefined;
  }
}

export function mountGarden(root, opts) {
  return new Garden(root, opts);
}
