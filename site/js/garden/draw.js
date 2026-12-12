// Canvas rendering for generated plants.
//
// drawPlant() renders a plant at a given age (seconds since planting). Nothing
// is pre-drawn: stems are integrated from their segment angles each call,
// leaves unfurl as they grow, and flower heads are built as 3D petal surfaces
// that are projected orthographically and depth-sorted.
//
// Visual language: flat fills, graphite outlines, and fills printed slightly
// off-register from the line work, like a cheap two-pass print.
//
// Wilting (opts.wilt, 0..1) is drawn the same way: stems lose turgor and bow
// toward the ground, leaves hang and dry out, petals sag, narrow and brown.
// The garden fades the plant out over the last part of it.

import { INK, mix, darken } from './palette.js';
import { easeOutCubic } from './plant.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
const WITHER = '#a8875a';   // dried petal
const DRY_LEAF = '#b8a05e'; // dried leaf / stem
const dry = (c, t) => (t > 0.004 ? mix(c, c === INK ? INK : DRY_LEAF, t) : c);

// ------------------------------------------------------------ outlines

// Normalised closed outline [u, y] with u along the organ (0 base, 1 tip)
// and y across it in [-1, 1]. Cached on the shape object.
function outline(shape) {
  if (shape._ol) return shape._ol;
  const detail = shape.serr || shape.lobes ? 30 : 11;
  const peak = shape.peak, a = shape.a ?? 0.7, b = shape.b ?? 2;
  const left = [];
  for (let i = 0; i <= detail; i++) {
    const t = i / detail;
    left.push([peak * t, Math.pow(Math.sin((t * Math.PI) / 2), a)]);
  }
  for (let i = 1; i <= detail; i++) {
    const psi = (i / detail) * (Math.PI / 2);
    const q = Math.pow(Math.sin(psi), 2 / b);
    const w = Math.pow(Math.cos(psi), 2 / b);
    left.push([peak + (1 - peak) * q, w]);
  }
  for (const p of left) {
    let [u, w] = p;
    if (shape.serr) w *= 1 - shape.serr * ((u * shape.teeth) % 1);
    if (shape.lobes && u > 0.06 && u < 0.92) {
      w *= 1 - shape.lobeDepth * Math.pow(Math.sin(u * shape.lobes * Math.PI), 2);
    }
    if (shape.heart && u < peak) u -= shape.heart * Math.sin(Math.PI * (u / peak));
    if ((shape.notch || shape.teeth) && !shape.serr && u > 0.6) {
      const y = w;
      const tip = smooth((u - 0.6) / 0.4);
      const T = shape.teeth === 2
        ? Math.exp(-Math.pow((y - 0.42) / 0.13, 2))
        : Math.exp(-Math.pow(y / 0.2, 2));
      u -= (shape.notch ?? 0.08) * T * tip;
    }
    p[0] = u; p[1] = w;
  }
  const ol = left.slice();
  for (let i = left.length - 2; i >= 1; i--) ol.push([left[i][0], -left[i][1]]);
  shape._ol = ol;
  return ol;
}

// ------------------------------------------------------------ stems

function computeStems(plant, age, time, sway, wilt = 0) {
  const geo = new Array(plant.stems.length).fill(null);
  for (const st of plant.stems) {
    const g = easeOutCubic((age - st.t0) / st.dur);
    if (g <= 0) continue;
    let bx = 0, by = 0, ba = st.restBase;
    if (st.parent >= 0) {
      const pg = geo[st.parent];
      if (!pg || pg.vis < st.attach - 1e-6) continue;
      const at = sampleStem(pg, st.attach);
      bx = at.x; by = at.y; ba = at.a + st.branchAngle;
    }
    const vis = st.length * g;
    const xs = [bx], ys = [by], as = [];
    let x = bx, y = by, rem = vis;
    const amp = sway ? 0.035 * st.sway * Math.min(1, st.length / 120) : 0;
    // wilting: bow toward whichever side the stem already leans
    const lean = st.restBase + st.angles[st.n - 1];
    // branches already inherit their parent's bend, so they add less of their own
    const bow = wilt ? (st.parent >= 0 ? 0.4 : 1.25) * wilt * (lean >= 0 ? 1 : -1) * Math.min(1, st.length / 90) : 0;
    const w = 1.1 + 40 / (st.length + 40);
    for (let i = 0; i < st.n && rem > 1e-6; i++) {
      const s = Math.min(st.segLen, rem);
      rem -= s;
      const off = amp ? amp * ((i + 1) / st.n) * Math.sin(time * w + st.phase - i * 0.09) : 0;
      const a = ba + st.angles[i] + off + (bow ? bow * Math.pow((i + 1) / st.n, 2) : 0);
      x += s * Math.sin(a);
      y -= s * Math.cos(a);
      xs.push(x); ys.push(y); as.push(a);
    }
    if (!as.length) as.push(ba);
    geo[st.id] = { st, g, vis, xs, ys, as };
  }
  return geo;
}

function sampleStem(geo, s) {
  const { st, xs, ys, as } = geo;
  const f = Math.min(s, geo.vis) / st.segLen;
  const i = Math.min(as.length - 1, Math.floor(f));
  const t = Math.min(1, f - i);
  const x1 = xs[i + 1] ?? xs[i], y1 = ys[i + 1] ?? ys[i];
  return { x: lerp(xs[i], x1, t), y: lerp(ys[i], y1, t), a: as[i] };
}

function stemWidth(geo, s) {
  const { st, g } = geo;
  const base = st.tipW + (st.baseW - st.tipW) * (1 - s / st.length);
  return base * (0.4 + 0.6 * g);
}

function stemPath(geo) {
  const { xs, ys, as } = geo;
  const m = xs.length;
  const L = [], R = [];
  for (let j = 0; j < m; j++) {
    const a = j === 0 ? as[0] : j === m - 1 ? as[m - 2] ?? as[0] : (as[j - 1] + as[j]) / 2;
    const s = Math.min(geo.vis, j * geo.st.segLen);
    let w = stemWidth(geo, s) / 2;
    if (j === m - 1 && geo.g < 1) w *= 0.7;
    const nx = Math.cos(a), ny = Math.sin(a);
    L.push([xs[j] - nx * w, ys[j] - ny * w]);
    R.push([xs[j] + nx * w, ys[j] + ny * w]);
  }
  const p = new Path2D();
  smoothLine(p, L, true);
  const tip = R[m - 1];
  p.lineTo(tip[0], tip[1]);
  smoothLine(p, R.reverse(), false);
  p.closePath();
  return p;
}

function smoothLine(p, pts, move) {
  if (move) p.moveTo(pts[0][0], pts[0][1]); else p.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    p.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  p.lineTo(last[0], last[1]);
}

// ------------------------------------------------------------ painting

function paint(ctx, path, fill, k, line = 1) {
  // fill off-register, then the key line on top
  ctx.save();
  ctx.translate(k.ox, k.oy);
  ctx.fillStyle = fill;
  ctx.fill(path);
  ctx.restore();
  if (line > 0) {
    ctx.lineWidth = k.lw * line;
    ctx.stroke(path);
  }
}

function polyPath(pts) {
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  p.closePath();
  return p;
}

// ------------------------------------------------------------ leaves

// Leaf blade in local space: midrib starts at (0,0) pointing up (-y) and
// bends with total turn `k` over its length.
function blade(x0, y0, a, L, shape, k, ratio) {
  const ol = outline(shape);
  const W = L * (ratio ?? shape.ratio);
  const ca = Math.cos(a), sa = Math.sin(a);
  const out = new Array(ol.length * 2);
  for (let i = 0; i < ol.length; i++) {
    const u = ol[i][0], y = ol[i][1];
    const phi = k * u;
    let mx, my;
    if (Math.abs(k) < 1e-4) { mx = 0; my = -L * u; }
    else { mx = (L * (1 - Math.cos(phi))) / k; my = (-L * Math.sin(phi)) / k; }
    const lx = mx + Math.cos(phi) * y * W;
    const ly = my + Math.sin(phi) * y * W;
    out[i * 2] = x0 + lx * ca - ly * sa;
    out[i * 2 + 1] = y0 + lx * sa + ly * ca;
  }
  return out;
}

function midrib(x0, y0, a, L, k, u0 = 0, u1 = 0.92, n = 6) {
  const ca = Math.cos(a), sa = Math.sin(a);
  const p = new Path2D();
  for (let i = 0; i <= n; i++) {
    const u = lerp(u0, u1, i / n);
    const phi = k * u;
    let mx, my;
    if (Math.abs(k) < 1e-4) { mx = 0; my = -L * u; }
    else { mx = (L * (1 - Math.cos(phi))) / k; my = (-L * Math.sin(phi)) / k; }
    const X = x0 + mx * ca - my * sa, Y = y0 + mx * sa + my * ca;
    if (i === 0) p.moveTo(X, Y); else p.lineTo(X, Y);
  }
  return p;
}

function drawBlade(ctx, x, y, a, L, shape, k, color, shade, kk, side) {
  const pts = blade(x, y, a, L, shape, k);
  const path = polyPath(pts);
  paint(ctx, path, color, kk, 0);
  // shade the half on the outer side of the midrib: a folded-paper look
  const half = pts.length / 2;
  const sidePts = side > 0 ? pts.slice(0, Math.floor(half / 2) * 2 + 2) : pts.slice(Math.floor(half / 2) * 2);
  if (sidePts.length > 4) {
    const mr = blade(x, y, a, L, shape, k, 0);
    const hp = new Path2D();
    hp.moveTo(sidePts[0], sidePts[1]);
    for (let i = 2; i < sidePts.length; i += 2) hp.lineTo(sidePts[i], sidePts[i + 1]);
    // close back along the midrib
    for (let i = mr.length - 2; i >= 0; i -= 2) hp.lineTo(mr[i], mr[i + 1]);
    hp.closePath();
    ctx.save();
    ctx.translate(kk.ox, kk.oy);
    ctx.fillStyle = shade;
    ctx.fill(hp);
    ctx.restore();
  }
  ctx.lineWidth = kk.lw;
  ctx.stroke(path);
  if (L > 9) {
    ctx.lineWidth = kk.lw * 0.6;
    ctx.stroke(midrib(x, y, a, L, k));
  }
}

function drawLeaf(ctx, leaf, geo, age, kk) {
  const g = geo[leaf.stem];
  if (!g || g.vis < leaf.s) return;
  const gl = easeOutCubic((age - leaf.t0) / leaf.dur);
  if (gl <= 0) return;
  const at = sampleStem(g, leaf.s);
  const side = leaf.side;
  const ww = kk.w;
  const a = at.a + side * leaf.angle * (0.2 + 0.8 * gl) * (1 + 0.6 * ww);
  let x = at.x, y = at.y;
  const k = side * (leaf.droop * (0.3 + 0.7 * gl) + 1.4 * ww);
  const lc = dry(leaf.color, 0.8 * ww), ls = dry(leaf.shade, 0.8 * ww);
  if (leaf.petiole) {
    const pl = leaf.petiole * gl;
    const nx = x + Math.sin(a) * pl, ny = y - Math.cos(a) * pl;
    ctx.lineWidth = kk.lw * 1.1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
    x = nx; y = ny;
  }
  const L = leaf.length * (0.12 + 0.88 * gl);
  if (leaf.compound) {
    // pinnate: a rachis with leaflet pairs and a terminal leaflet
    const c = leaf.compound;
    ctx.lineWidth = kk.lw;
    ctx.stroke(midrib(x, y, a, L, k * 0.5, 0, 1, 8));
    const lsz = c.leaflet * (0.12 + 0.88 * gl);
    const ca = Math.cos(a), sa = Math.sin(a);
    const pt = (u) => {
      const phi = k * 0.5 * u;
      let mx, my;
      if (Math.abs(k) < 1e-4) { mx = 0; my = -L * u; }
      else { mx = (L * (1 - Math.cos(phi))) / (k * 0.5); my = (-L * Math.sin(phi)) / (k * 0.5); }
      return [x + mx * ca - my * sa, y + mx * sa + my * ca, a + phi];
    };
    for (let j = 0; j < c.pairs; j++) {
      const u = 0.38 + (0.5 * j) / Math.max(1, c.pairs);
      const [px, py, pa] = pt(u);
      const open = 0.35 + 0.65 * gl;
      drawBlade(ctx, px, py, pa - 1.0 * open - 0.5 * ww, lsz * 0.9, c.shape, -0.2 - ww, lc, ls, kk, -1);
      drawBlade(ctx, px, py, pa + 1.0 * open + 0.5 * ww, lsz * 0.9, c.shape, 0.2 + ww, lc, ls, kk, 1);
    }
    const [tx, ty, ta] = pt(1);
    drawBlade(ctx, tx, ty, ta, lsz * 1.1, c.shape, k * 0.3, lc, ls, kk, side);
    return;
  }
  drawBlade(ctx, x, y, a, L, leaf.shape, k, lc, ls, kk, side);
}

// ------------------------------------------------------------ flower heads

const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};

function headFrame(a, tilt, roll) {
  const tangent = [Math.sin(a), -Math.cos(a), 0];
  const n = V.norm(V.add(V.mul(tangent, Math.cos(tilt)), [0, 0, Math.sin(tilt)]));
  const ref = [Math.cos(a + roll), Math.sin(a + roll), 0];
  const e1 = V.norm(V.add(ref, V.mul(n, -V.dot(ref, n))));
  const e2 = V.cross(n, e1);
  return { n, e1, e2 };
}

// Build a petal as a 3D surface, return projected outline + depth + facing.
function petal3d(F, ox, oy, phi, rho, lift, L, W, theta, curve, cup, shape) {
  const { n, e1, e2 } = F;
  const c = Math.cos(phi), s = Math.sin(phi);
  const r = [c * e1[0] + s * e2[0], c * e1[1] + s * e2[1], c * e1[2] + s * e2[2]];
  const t = V.cross(n, r);
  const ol = outline(shape);
  const bx = r[0] * rho + n[0] * lift, by = r[1] * rho + n[1] * lift, bz = r[2] * rho + n[2] * lift;
  const pts = new Array(ol.length * 2);
  let zs = 0;
  const kc = Math.abs(curve) < 1e-3 ? 0 : curve;
  for (let i = 0; i < ol.length; i++) {
    const u = ol[i][0], y = ol[i][1];
    const th = theta + kc * u;
    let ar, an;
    if (kc === 0) { ar = u * Math.cos(theta); an = u * Math.sin(theta); }
    else { ar = (Math.sin(th) - Math.sin(theta)) / kc; an = (Math.cos(theta) - Math.cos(th)) / kc; }
    // direction along the petal and its upper-surface normal
    const dr = Math.cos(th), dn = Math.sin(th);
    const mr = -dn, mn = dr; // m = cross(d, t) expressed in (r, n)
    const yw = y * W, cw = cup * y * y * W;
    const pr = L * ar + mr * cw, pn = L * an + mn * cw;
    const X = bx + r[0] * pr + n[0] * pn + t[0] * yw;
    const Y = by + r[1] * pr + n[1] * pn + t[1] * yw;
    const Z = bz + r[2] * pr + n[2] * pn + t[2] * yw;
    pts[i * 2] = ox + X; pts[i * 2 + 1] = oy + Y;
    zs += Z;
  }
  const thm = theta + kc * 0.5;
  const mz = -Math.sin(thm) * r[2] + Math.cos(thm) * n[2];
  return { pts, z: zs / ol.length, front: mz >= 0 };
}

function petalColors(layer, p) {
  if (p._face) return p;
  const c = layer.colors;
  if (c.inner && p.sTheta !== undefined) {
    p._face = mix(c.inner, c.face, Math.pow(p.sTheta, 0.6));
    p._back = mix(darken(c.back, 0.1), c.back, p.sTheta);
  } else { p._face = c.face; p._back = c.back; }
  return p;
}

function layerParam(v, q) { return Array.isArray(v) ? lerp(v[0], v[1], q ?? 1) : v; }

function drawHead(ctx, head, geo, age, kk) {
  const g = geo[head.stem];
  if (!g || g.g < 0.98) return;
  const t = age - head.t0;
  if (t <= 0) return;
  const at = sampleStem(g, g.vis);
  const bud = easeOutCubic(t / head.budDur);
  const openT = (t - head.budDur) / head.openDur;
  const headOpen = Math.min(head.maxOpen, smooth(openT));
  const F = headFrame(at.a, head.tilt * headOpen, head.roll);
  const items = [];
  const bs = 0.25 + 0.75 * bud;

  if (head.kind === 'umbel') return drawUmbel(ctx, head, at, F, bud, headOpen, kk);

  const addLayer = (layer, isSepal) => {
    const N = layer.petals.length;
    for (const p of layer.petals) {
      const stagger = p.sTheta !== undefined ? 1 - p.sTheta : (p.k / N) * 0.35;
      let pk = clamp01(openT * 1.5 - stagger * 0.5);
      pk = Math.min(pk, head.maxOpen);
      if (isSepal) pk = Math.min(1, clamp01(openT * 1.4));
      const e = smooth(pk);
      const L = layer.L * (p.sL ?? 1) * bs * (isSepal ? 1 : 0.34 + 0.66 * e);
      const W = layer.W * (p.sL ?? 1) * bs * (isSepal ? 1 : 0.55 + 0.45 * e);
      let theta = lerp(layer.thetaClosed, layerParam(layer.theta, p.sTheta), e);
      let curve = lerp(layer.curveClosed, layerParam(layer.curve, p.sTheta), e);
      // wilting: petals go one after another, sagging back and shrivelling
      const pw = kk.w ? clamp01(kk.w * 1.35 - ((p.k * 0.37) % 1) * 0.35) : 0;
      if (pw) { theta = lerp(theta, -1.15, pw); curve += 0.9 * pw; }
      const rho = (p.rho ?? layer.rho ?? 0) * bs;
      const geo3 = petal3d(F, at.x, at.y, p.phi, rho, layer.lift, L * (1 - 0.18 * pw), W * (1 - 0.4 * pw), theta, curve, layer.cup * e, layer.shape);
      petalColors(layer, p);
      let fill = geo3.front ? p._face : p._back;
      if (pw) fill = mix(fill, isSepal ? DRY_LEAF : WITHER, 0.75 * pw);
      items.push({ ...geo3, fill, eye: !isSepal && !pw && layer.colors.eye && geo3.front ? { layer, p, L, W, theta, curve, rho } : null });
    }
  };
  if (head.sepals) addLayer(head.sepals, true);
  for (const layer of head.layers) addLayer(layer, false);
  items.sort((a, b) => a.z - b.z);

  // facing away: the receptacle sits behind the petals
  const diskFirst = head.disk && F.n[2] < 0;
  if (diskFirst) drawDisk(ctx, head, at, F, bud, openT, kk);
  for (const it of items) {
    const path = polyPath(it.pts);
    paint(ctx, path, it.fill, kk, 0.85);
    if (it.eye) {
      const e = it.eye;
      const eg = petal3d(F, at.x, at.y, e.p.phi, e.rho, e.layer.lift, e.L * 0.34, e.W * 0.85, e.theta, e.curve * 0.34, 0, e.layer.shape);
      ctx.fillStyle = e.layer.colors.eye;
      ctx.fill(polyPath(eg.pts));
    }
  }
  if (head.disk && !diskFirst) drawDisk(ctx, head, at, F, bud, openT, kk);
  if (head.center && F.n[2] > 0.2 && headOpen > 0.6) {
    ctx.fillStyle = head.center.color;
    ctx.beginPath();
    const c = V.mul(F.n, head.layers[0].L * 0.25);
    ctx.arc(at.x + c[0], at.y + c[1], head.center.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = kk.lw * 0.7;
    ctx.stroke();
  }
}

// Composite disk: florets placed by Vogel's model (golden-angle phyllotaxis)
// on a shallow dome; they open from the rim inward, as in real composites.
function drawDisk(ctx, head, at, F, bud, openT, kk) {
  const d = head.disk;
  const R = d.r * (0.4 + 0.6 * bud);
  const N = d.count;
  const fr = (R / Math.sqrt(N)) * 0.92;
  const open = clamp01(openT * 1.2);
  // base disc
  const ring = [];
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    const c = Math.cos(ang), s = Math.sin(ang);
    ring.push(at.x + (F.e1[0] * c + F.e2[0] * s) * R * 1.04, at.y + (F.e1[1] * c + F.e2[1] * s) * R * 1.04);
  }
  const dc = kk.w ? mix(d.color, WITHER, 0.7 * kk.w) : d.color;
  const darkDisk = darken(dc, 0.35);
  paint(ctx, polyPath(ring), darken(dc, 0.15), kk, 0.8);
  if (F.n[2] < -0.05) return; // seen from behind: only the receptacle
  const pts = [];
  for (let k = 0; k < N; k++) {
    const q = Math.sqrt((k + 0.5) / N);
    const ang = k * 2.39996323;
    const rr = q * R;
    const h = d.dome * R * (1 - q * q);
    const c = Math.cos(ang), s = Math.sin(ang);
    const x = at.x + (F.e1[0] * c + F.e2[0] * s) * rr + F.n[0] * h;
    const y = at.y + (F.e1[1] * c + F.e2[1] * s) * rr + F.n[1] * h;
    const z = (F.e1[2] * c + F.e2[2] * s) * rr + F.n[2] * h;
    pts.push([x, y, z, q]);
  }
  // two batched paths (open / still closed) instead of one call per floret
  const pOpen = new Path2D(), pClosed = new Path2D();
  for (const [x, y, , q] of pts) {
    const isOpen = q > 1 - open;
    const r = fr * (isOpen ? 1 : 0.8);
    const p = isOpen ? pOpen : pClosed;
    p.moveTo(x + r, y);
    p.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.lineWidth = kk.lw * 0.45;
  ctx.fillStyle = darkDisk; ctx.fill(pClosed); ctx.stroke(pClosed);
  ctx.fillStyle = dc; ctx.fill(pOpen); ctx.stroke(pOpen);
}

function drawUmbel(ctx, head, at, F, bud, headOpen, kk) {
  const u = head.umbel;
  const spread = lerp(0.15, u.spread, headOpen) + 0.7 * kk.w;
  const L = u.len * (0.3 + 0.7 * bud);
  const ends = [];
  for (const ray of u.rays) {
    const c = Math.cos(ray.phi), s = Math.sin(ray.phi);
    const r = [F.e1[0] * c + F.e2[0] * s, F.e1[1] * c + F.e2[1] * s, F.e1[2] * c + F.e2[2] * s];
    const d = V.add(V.mul(F.n, Math.cos(spread)), V.mul(r, Math.sin(spread)));
    const len = L * ray.len;
    ends.push([at.x + d[0] * len, at.y + d[1] * len, d[2], r]);
  }
  ctx.lineWidth = kk.lw * 0.8;
  ctx.strokeStyle = INK;
  for (const e of ends) { ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(e[0], e[1]); ctx.stroke(); }
  const fr = u.floretR * (0.3 + 0.7 * headOpen) * (1 - 0.35 * kk.w);
  const petals = new Path2D(), eyes = new Path2D();
  for (const [x, y] of ends) {
    for (let j = 0; j < u.florets; j++) {
      const ang = (j / u.florets) * Math.PI * 2;
      const fx = x + Math.cos(ang) * fr * 1.35 * headOpen;
      const fy = y + Math.sin(ang) * fr * 1.35 * headOpen;
      petals.moveTo(fx + fr, fy);
      petals.arc(fx, fy, fr, 0, Math.PI * 2);
    }
    eyes.moveTo(x + fr * 0.7, y);
    eyes.arc(x, y, fr * 0.7, 0, Math.PI * 2);
  }
  ctx.lineWidth = kk.lw * 0.55;
  ctx.fillStyle = mix(headOpen > 0.3 ? u.colors.face : u.colors.back, WITHER, 0.75 * kk.w);
  ctx.fill(petals); ctx.stroke(petals);
  ctx.fillStyle = u.colors.eye;
  ctx.fill(eyes);
}

// ------------------------------------------------------------ plant

export function drawPlant(ctx, plant, age, time, opts = {}) {
  const px = opts.px ?? 1;
  const kk = {
    lw: (opts.line ?? 1.15) / px,
    ox: (opts.offset ?? 0.9) / px,
    oy: (opts.offset ?? 0.9) * 0.7 / px,
    w: smooth(clamp01((opts.wilt ?? 0) / 0.75)), // wilt progress for organs
  };
  ctx.strokeStyle = INK;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const geo = computeStems(plant, age, time, opts.sway !== false, kk.w);
  const main = plant.stems[0];

  // the seed, splitting as the shoot emerges, then left behind
  const seedFade = clamp01((age - main.t0 - 1.5) / 1.5);
  if (seedFade < 1) {
    const sw = 1 - seedFade;
    const split = clamp01((age - main.t0 + 0.3) / 0.8);
    ctx.save();
    ctx.globalAlpha = sw;
    for (const sgn of split > 0 ? [-1, 1] : [0]) {
      const p = new Path2D();
      p.ellipse(sgn * split * 2.2, -2.2, 2.6 * (sgn ? 0.75 : 1), 3.4, sgn * split * 0.6, 0, Math.PI * 2);
      paint(ctx, p, plant.seedColor, kk, 0.8);
    }
    ctx.restore();
  }

  for (const leaf of plant.leaves) if (leaf.back) drawLeaf(ctx, leaf, geo, age, kk);

  for (const g of geo) {
    if (!g) continue;
    paint(ctx, stemPath(g), kk.w ? dry(g.st.color, 0.7 * kk.w) : g.st.color, kk, 0.9);
  }
  for (const th of plant.thorns) {
    const g = geo[th.stem];
    if (!g || g.vis < th.s) continue;
    const at = sampleStem(g, th.s);
    const w = stemWidth(g, th.s) / 2;
    const a = at.a + th.side * Math.PI / 2;
    const nx = Math.sin(a), ny = -Math.cos(a);
    const tx = Math.sin(at.a), ty = -Math.cos(at.a);
    const sz = th.size * g.g;
    const p = new Path2D();
    p.moveTo(at.x + nx * w - tx * sz * 0.5, at.y + ny * w - ty * sz * 0.5);
    p.lineTo(at.x + nx * (w + sz) + tx * sz * 0.4, at.y + ny * (w + sz) + ty * sz * 0.4);
    p.lineTo(at.x + nx * w + tx * sz * 0.4, at.y + ny * w + ty * sz * 0.4);
    p.closePath();
    paint(ctx, p, g.st._thorn ??= darken(g.st.color, 0.3), kk, 0.7);
  }

  const cot = plant.cotyledons;
  if (cot && geo[cot.stem] && geo[cot.stem].vis >= cot.s) {
    const grow = easeOutCubic((age - cot.t0) / cot.dur);
    const wither = 1 - smooth((age - cot.t0 - 7) / 3);
    const L = cot.length * grow * wither;
    if (L > 0.3) {
      const at = sampleStem(geo[cot.stem], cot.s);
      const shape = { peak: 0.45, b: 2, a: 0.6, ratio: 0.55 };
      for (const side of [-1, 1]) {
        drawBlade(ctx, at.x, at.y, at.a + side * 1.05, L, shape, side * 0.3, mix(cot.color, '#ffd445', 1 - wither), darken(cot.color, 0.2), kk, side);
      }
    }
  }

  for (const leaf of plant.leaves) if (!leaf.back) drawLeaf(ctx, leaf, geo, age, kk);
  for (const head of plant.heads) drawHead(ctx, head, geo, age, kk);
}

export function plantBounds(plant) {
  // rough bounds at maturity (used for hit-testing and layout)
  const geo = computeStems(plant, plant.maturity, 0, false);
  let minX = 0, maxX = 0, minY = 0;
  for (const g of geo) {
    if (!g) continue;
    for (let i = 0; i < g.xs.length; i++) {
      minX = Math.min(minX, g.xs[i]); maxX = Math.max(maxX, g.xs[i]); minY = Math.min(minY, g.ys[i]);
    }
  }
  // generous margins: leaves and flower heads reach well past the stems
  return { minX: minX - 52, maxX: maxX + 52, minY: minY - 48, maxY: 10 };
}
