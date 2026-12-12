// Fourier playground UI: draw a closed shape (or pick one) and watch it
// rebuilt from its largest Fourier terms, drawn as chained circles.
import { resample, dft, byAmplitude, evaluate, energyShare } from './fourier.js';
import { MARK_PATH, RABBIT, STAR } from './paths.js';

const N = 256;
const STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const INK = '#292d35', BLUE = '#335dff', RED = '#ff6047';
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function svgPathPoints(d, n = 600) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  svg.append(p);
  document.body.append(svg);
  const L = p.getTotalLength();
  const pts = [];
  for (let i = 0; i < n; i++) { const q = p.getPointAtLength((i / n) * L); pts.push([q.x, q.y]); }
  svg.remove();
  return pts;
}

export class Playground {
  constructor(root) {
    this.root = root;
    this.canvas = root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.range = root.querySelector('[data-terms]');
    this.readout = root.querySelector('[data-readout]');
    this.playBtn = root.querySelector('[data-play]');
    this.t = 0;
    this.playing = !reduced();
    this.visible = true;
    this.trace = [];
    this.range.max = String(STEPS.length - 1);
    this.range.value = String(STEPS.indexOf(24));
    this.presets = { p: () => svgPathPoints(MARK_PATH), rabbit: () => RABBIT, star: () => STAR };
    this.raw = this.presets.rabbit();
    this.fit = true;
    this.bind();
    this.resize();
    this.updatePlay();
    this.kick();
  }

  get count() { return STEPS[Number(this.range.value)]; }

  setPath(points, fit) {
    this.raw = points;
    this.fit = fit;
    this.compute();
  }

  compute() {
    let pts = this.raw;
    if (this.fit) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const s = Math.min((this.w * 0.62) / (maxX - minX || 1), (this.h * 0.74) / (maxY - minY || 1));
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      pts = pts.map(([x, y]) => [this.w / 2 + (x - cx) * s, this.h / 2 + (y - cy) * s]);
    }
    this.samples = resample(pts, N);
    if (!this.samples.length) return;
    this.terms = byAmplitude(dft(this.samples));
    this.refreshCurve();
  }

  refreshCurve() {
    const K = this.count;
    this.curve = [];
    for (let i = 0; i <= 720; i++) this.curve.push(evaluate(this.terms, i / 720, K));
    this.trace = [];
    const share = energyShare(this.terms, K);
    const pct = share > 0.9995 ? '100' : (share * 100).toFixed(share > 0.99 ? 2 : 1);
    this.readout.textContent = `${K} of ${N} circles, keeping ${pct}% of the shape's energy`;
    this.range.setAttribute('aria-valuetext', `${K} circles`);
    this.draw();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const scale = this.w ? r.width / this.w : 1;
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    if (!this.fit && this.raw && scale !== 1) this.raw = this.raw.map(([x, y]) => [x * scale, y * scale]);
    this.compute();
  }

  draw() {
    const { ctx, dpr, w, h } = this;
    if (!this.terms) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = ctx.lineCap = 'round';
    // the original path, dotted
    ctx.strokeStyle = 'rgba(41,45,53,.38)';
    ctx.setLineDash([1.5, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    this.samples.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);
    // reconstruction so far (full curve faintly, this lap boldly)
    ctx.strokeStyle = 'rgba(51,93,255,.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    this.curve.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    if (this.trace.length > 1) {
      ctx.strokeStyle = BLUE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      this.trace.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    // the circles
    const K = this.count;
    let x = 0, y = 0;
    ctx.lineWidth = 1;
    for (let i = 0; i < K; i++) {
      const c = this.terms[i];
      const a = 2 * Math.PI * c.k * this.t + c.phase;
      const nx = x + c.amp * Math.cos(a), ny = y + c.amp * Math.sin(a);
      if (c.k !== 0 && c.amp > 0.4) {
        ctx.strokeStyle = 'rgba(41,45,53,.45)';
        ctx.beginPath(); ctx.arc(x, y, c.amp, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
      }
      x = nx; y = ny;
    }
    ctx.fillStyle = RED;
    ctx.strokeStyle = INK;
    ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (this.drawing) {
      ctx.strokeStyle = RED; ctx.lineWidth = 2.5;
      ctx.beginPath();
      this.drawing.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
    }
  }

  kick() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  frame(t) {
    if (!this.playing || !this.visible || document.hidden || this.drawing) { this.running = false; this.draw(); return; }
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    const period = 9;
    this.t += dt / period;
    if (this.t >= 1) { this.t -= 1; this.trace = []; }
    this.trace.push(evaluate(this.terms, this.t, this.count));
    this.draw();
    requestAnimationFrame((tt) => this.frame(tt));
  }

  updatePlay() {
    this.playBtn.textContent = this.playing ? 'pause' : 'play';
    this.playBtn.setAttribute('aria-pressed', String(this.playing));
  }

  bind() {
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; if (this.visible) this.kick(); }).observe(this.canvas);
    document.addEventListener('visibilitychange', () => this.kick());
    this.range.addEventListener('input', () => this.refreshCurve());
    this.playBtn.addEventListener('click', () => { this.playing = !this.playing; this.updatePlay(); this.kick(); });
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-preset]');
      if (!b) return;
      for (const x of this.root.querySelectorAll('[data-preset]')) x.setAttribute('aria-pressed', String(x === b));
      this.t = 0;
      this.setPath(this.presets[b.dataset.preset](), true);
      this.kick();
    });
    const pos = (e) => { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.drawing = [pos(e)];
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.drawing) return;
      const p = pos(e), q = this.drawing[this.drawing.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 2) { this.drawing.push(p); this.draw(); }
    });
    const end = () => {
      if (!this.drawing) return;
      const pts = this.drawing;
      this.drawing = null;
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (pts.length > 8 && len > 80) {
        for (const x of this.root.querySelectorAll('[data-preset]')) x.setAttribute('aria-pressed', 'false');
        this.t = 0;
        this.setPath(pts, false);
      }
      this.kick();
      this.draw();
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }
}

export function mountPlayground(root) { return new Playground(root); }
