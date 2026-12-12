// Procedural plant generation.
//
// A plant is a small tree of stems. Each stem is a chain of segment angles
// (relative to the stem's base direction) that is re-integrated every frame,
// so growth and sway bend the geometry instead of moving a finished drawing.
// Leaves, thorns and flower heads hang off stems at an arc length, and each
// organ has a start time derived from when the stem actually reaches it.
//
// Everything is generated from a single 32-bit seed, so a (seed, family)
// pair always produces the same plant.

import { Rng } from './rng.js';
import { PETALS, LEAVES, STEMS, darken, mix } from './palette.js';

export const FAMILIES = ['rose', 'aster', 'bell', 'wild'];
export const FAMILY_NAMES = {
  rose: 'rose',
  aster: 'aster',
  bell: 'bellflower',
  wild: 'wildflower',
};

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// Stem growth uses easeOutCubic; this is its inverse, used to schedule
// organs at the moment the growing tip passes their attachment point.
export const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const invEaseOutCubic = (g) => 1 - Math.cbrt(1 - clamp01(g));

function makeStem(plant, rng, o) {
  const n = o.segments ?? Math.max(6, Math.round(o.length / 7));
  const segLen = o.length / n;
  const angles = new Float32Array(n);
  let rel = 0, drift = 0;
  const curl = o.curl ?? 0, wobble = o.wobble ?? 0.01, pull = o.pull ?? 0.05;
  const target = o.target ?? 0;
  for (let i = 0; i < n; i++) {
    drift = drift * 0.82 + rng.normal() * wobble;
    rel += curl / n + drift;
    const world = o.restBase + rel;
    rel += (target - world) * pull;
    angles[i] = rel;
  }
  const stem = {
    id: plant.stems.length,
    parent: o.parent ?? -1,
    attach: o.attach ?? 0,          // arc length on parent
    branchAngle: o.branchAngle ?? 0, // relative to parent tangent at attach
    restBase: o.restBase,           // world angle of base at rest (generation only)
    angles, n, segLen,
    length: o.length,
    baseW: o.baseW, tipW: o.tipW,
    color: o.color,
    t0: o.t0, dur: o.dur,
    sway: o.sway ?? 1,
    phase: rng.range(0, Math.PI * 2),
  };
  plant.stems.push(stem);
  return stem;
}

// World rest angle along a stem (used while generating children)
function restAngleAt(stem, s) {
  const i = Math.min(stem.n - 1, Math.max(0, Math.floor(s / stem.segLen)));
  return stem.restBase + stem.angles[i];
}

export function timeAt(stem, s) {
  return stem.t0 + stem.dur * invEaseOutCubic(s / stem.length);
}

function branch(plant, rng, parent, fraction, side, o) {
  const attach = parent.length * fraction;
  const branchAngle = side * o.spread;
  const restBase = restAngleAt(parent, attach) + branchAngle;
  return makeStem(plant, rng, {
    ...o,
    parent: parent.id,
    attach,
    branchAngle,
    restBase,
    t0: timeAt(parent, attach) + (o.delay ?? 0.4),
  });
}

// ---------------------------------------------------------------- leaves

function leafShape(rng, kind) {
  switch (kind) {
    case 'lance': return { peak: rng.range(0.3, 0.45), b: rng.range(1.0, 1.4), a: 0.8, ratio: rng.range(0.16, 0.26), serr: 0, lobes: 0 };
    case 'ovate': return { peak: rng.range(0.32, 0.45), b: rng.range(1.5, 2.0), a: 0.7, ratio: rng.range(0.32, 0.45), serr: rng.chance(0.6) ? rng.range(0.05, 0.1) : 0, teeth: rng.int(7, 11), lobes: 0 };
    case 'heart': return { peak: rng.range(0.2, 0.3), b: rng.range(1.3, 1.7), a: 0.6, ratio: rng.range(0.42, 0.55), heart: rng.range(0.12, 0.22), serr: rng.chance(0.5) ? 0.06 : 0, teeth: rng.int(8, 12), lobes: 0 };
    case 'linear': return { peak: rng.range(0.12, 0.25), b: 1, a: 0.6, ratio: rng.range(0.06, 0.1), serr: 0, lobes: 0 };
    case 'lobed': return { peak: rng.range(0.4, 0.55), b: 1.3, a: 0.8, ratio: rng.range(0.28, 0.38), serr: 0, lobes: rng.int(3, 5), lobeDepth: rng.range(0.35, 0.6) };
    default: return leafShape(rng, 'lance');
  }
}

function addLeaf(plant, rng, stem, s, side, o) {
  const shape = o.shape ?? leafShape(rng, o.kind ?? 'lance');
  const color = o.color ?? rng.pick(LEAVES);
  plant.leaves.push({
    stem: stem.id, s, side,
    angle: o.angle ?? rng.range(0.6, 1.1),
    length: o.length,
    petiole: o.petiole ?? 0,
    droop: o.droop ?? rng.range(0.2, 0.7),
    shape, color, shade: darken(color, 0.22),
    compound: o.compound ?? null,
    back: o.back ?? rng.chance(0.35),
    t0: timeAt(stem, s) + (o.delay ?? rng.range(0.2, 0.8)),
    dur: o.dur ?? rng.range(2.2, 3.6),
  });
}

// ---------------------------------------------------------------- heads

function petalSet(o) {
  // Returns an array of petal descriptors arranged by azimuth.
  const petals = [];
  const { count, golden, jitter = 0, rng } = o;
  for (let k = 0; k < count; k++) {
    const phi = golden
      ? k * 2.39996323 + o.phase
      : (k / count) * Math.PI * 2 + o.phase + (rng ? rng.normal() * jitter : 0);
    petals.push({ k, phi });
  }
  return petals;
}

function addHead(plant, rng, stem, o) {
  const head = {
    stem: stem.id,
    kind: o.kind,        // 'petals' | 'umbel'
    tilt: o.tilt,        // 0 = looking along the stem, PI/2 = facing the viewer
    roll: o.roll ?? 0,
    t0: timeAt(stem, stem.length) - (o.overlap ?? 0.6),
    budDur: o.budDur ?? rng.range(2.4, 3.6),
    openDur: o.openDur ?? rng.range(3.5, 5.5),
    maxOpen: o.maxOpen ?? 1,   // < 1 leaves the flower as a bud
    layers: o.layers,          // [{petals:[...], L, W, theta, thetaClosed, curve, curveClosed, shape, colors, rho, lift, cup}]
    sepals: o.sepals ?? null,
    disk: o.disk ?? null,
    umbel: o.umbel ?? null,
    center: o.center ?? null,
    scale: o.scale ?? 1,
  };
  plant.heads.push(head);
  return head;
}

function sepalLayer(rng, color, L, count = 5) {
  return {
    petals: petalSet({ count, phase: rng.range(0, 6.28) }),
    L, W: L * 0.32,
    theta: -0.35, thetaClosed: 1.35,
    curve: -0.3, curveClosed: 0.25,
    shape: { peak: 0.3, b: 1.1, a: 0.8 },
    colors: { face: color, back: darken(color, 0.15), eye: null },
    rho: 0.6, lift: 0, cup: 0.15,
  };
}

function finalize(plant) {
  let end = 0;
  for (const s of plant.stems) end = Math.max(end, s.t0 + s.dur);
  for (const l of plant.leaves) end = Math.max(end, l.t0 + l.dur);
  for (const h of plant.heads) end = Math.max(end, h.t0 + h.budDur + h.openDur * 1.6);
  plant.maturity = end + 0.5;
  return plant;
}

function basePlant(seed, family, rng) {
  return {
    seed, family,
    stems: [], leaves: [], heads: [], thorns: [],
    cotyledons: null,
    seedColor: mix('#b98b55', '#292d35', rng.range(0.05, 0.3)),
    maturity: 0,
  };
}

function addCotyledons(plant, rng, stem) {
  plant.cotyledons = {
    stem: stem.id, s: Math.min(7, stem.length * 0.05),
    length: rng.range(7, 10), color: LEAVES[0],
    t0: stem.t0 + 0.2, dur: 1.6,
  };
}

// ---------------------------------------------------------------- families

function rose(seed, rng) {
  const plant = basePlant(seed, 'rose', rng);
  const r = rng.fork();
  const height = r.range(150, 235);
  const stemColor = rng.pick(STEMS);
  const main = makeStem(plant, r, {
    length: height, restBase: r.normal() * 0.07,
    curl: r.range(-0.4, 0.4), wobble: 0.012, pull: 0.06,
    baseW: 4.2, tipW: 2.0, color: stemColor, t0: 1.4, dur: r.range(9, 12.5),
  });
  addCotyledons(plant, rng, main);

  const lr = rng.fork();
  const nLeaves = lr.int(3, 5);
  let side = lr.sign();
  for (let i = 0; i < nLeaves; i++) {
    const f = 0.16 + (0.62 * (i + lr.range(0.1, 0.6))) / nLeaves;
    addLeaf(plant, lr, main, f * height, side, {
      length: lr.range(26, 42), angle: lr.range(0.75, 1.15), droop: lr.range(0.1, 0.35),
      compound: { pairs: lr.int(1, 2), leaflet: lr.range(11, 16), shape: leafShape(lr, 'ovate') },
      kind: 'ovate',
    });
    side = -side;
  }
  const tr = rng.fork();
  const nThorns = tr.int(4, 9);
  for (let i = 0; i < nThorns; i++) {
    plant.thorns.push({ stem: main.id, s: tr.range(0.1, 0.85) * height, side: tr.sign(), size: tr.range(2.6, 4.2) });
  }

  const pr = rng.fork();
  const palette = pr.weighted([[PETALS.vermilion, 3], [PETALS.coral, 3], [PETALS.yellow, 2], [PETALS.cream, 2], [PETALS.periwinkle, 0.6]]);
  const headOpts = (scale, h) => {
    const count = Math.round(pr.range(16, 36) * (0.7 + 0.3 * scale));
    const L = pr.range(20, 28) * scale;
    const layerRho = L * 0.18;
    const petals = [];
    // inner petals are small, tightly cupped; outer petals large and reflexed
    for (let k = 0; k < count; k++) {
      const q = k / (count - 1); // 0 = innermost
      petals.push({
        k, phi: k * 2.39996323,
        sL: 0.42 + 0.58 * Math.pow(q, 0.7),
        sTheta: q,
        rho: layerRho * Math.sqrt(q),
      });
    }
    return {
      kind: 'petals', tilt: pr.range(0.35, 1.2) , scale,
      layers: [{
        petals, L, W: L * pr.range(0.62, 0.9),
        theta: [pr.range(1.2, 1.45), pr.range(0.15, 0.55)], // inner -> outer
        thetaClosed: 1.5,
        curve: [pr.range(0.2, 0.6), -pr.range(0.4, 1.3)],
        curveClosed: 0.2,
        shape: { peak: pr.range(0.55, 0.7), b: pr.range(1.9, 2.6), a: 0.7, notch: pr.range(0.02, 0.07) },
        colors: { face: palette.face, back: palette.back, eye: null, inner: darken(palette.face, 0.18) },
        cup: pr.range(0.25, 0.45), lift: 0,
      }],
      sepals: sepalLayer(pr, stemColor, L * 0.65),
      overlap: 0.4,
      maxOpen: h ?? 1,
    };
  };
  addHead(plant, pr, main, headOpts(1));

  if (rng.chance(0.55)) {
    const br = rng.fork();
    const side2 = br.sign();
    const b = branch(plant, br, main, br.range(0.5, 0.68), side2, {
      length: height * br.range(0.3, 0.45), spread: br.range(0.45, 0.8),
      curl: -side2 * br.range(0.2, 0.6), wobble: 0.01, pull: 0.08,
      baseW: 2.6, tipW: 1.6, color: stemColor, dur: br.range(5, 7),
    });
    addLeaf(plant, br, b, b.length * 0.45, -side2, {
      length: br.range(20, 28), angle: 0.9, droop: 0.2,
      compound: { pairs: 1, leaflet: br.range(9, 12), shape: leafShape(br, 'ovate') }, kind: 'ovate',
    });
    addHead(plant, pr, b, headOpts(0.72, br.chance(0.45) ? 0.18 : 1));
  }
  return finalize(plant);
}

function aster(seed, rng) {
  const plant = basePlant(seed, 'aster', rng);
  const r = rng.fork();
  const height = r.range(120, 215);
  const stemColor = rng.pick(STEMS);
  const main = makeStem(plant, r, {
    length: height, restBase: r.normal() * 0.1,
    curl: r.range(-0.7, 0.7), wobble: 0.016, pull: 0.04,
    baseW: 3.0, tipW: 1.5, color: stemColor, t0: 1.2, dur: r.range(8, 11),
  });
  addCotyledons(plant, rng, main);

  const style = rng.weighted([['daisy', 3], ['susan', 3], ['cone', 2], ['cosmos', 2.5], ['michaelmas', 2]]);
  const lr = rng.fork();
  const leafKind = style === 'cosmos' ? 'linear' : lr.pick(['lance', 'lance', 'ovate', 'lobed']);
  const nLeaves = lr.int(4, 8);
  let side = lr.sign();
  for (let i = 0; i < nLeaves; i++) {
    const f = 0.08 + 0.62 * (i / nLeaves) + lr.range(0, 0.05);
    const shrink = 1 - 0.55 * (i / nLeaves);
    const kind = style === 'cosmos' ? 'linear' : leafKind;
    addLeaf(plant, lr, main, f * height, side, {
      kind, length: (kind === 'linear' ? lr.range(30, 44) : lr.range(24, 36)) * shrink,
      angle: lr.range(0.45, 0.95), droop: lr.range(0.3, 0.9),
    });
    side = -side;
  }

  const pr = rng.fork();
  const P = {
    daisy: () => ({ col: PETALS.cream, disk: PETALS.yellow.face, n: pr.int(20, 32), ratio: pr.range(0.16, 0.22), theta: pr.range(0.02, 0.2), curve: pr.range(-0.3, 0.1), dome: 0.18, diskR: 0.32, teeth: 0 }),
    susan: () => ({ col: pr.chance(0.7) ? PETALS.yellow : PETALS.butter, disk: '#3d424c', n: pr.int(12, 19), ratio: pr.range(0.22, 0.3), theta: pr.range(-0.12, 0.12), curve: pr.range(-0.5, 0), dome: 0.35, diskR: 0.3, teeth: pr.chance(0.5) ? 1 : 0 }),
    cone: () => ({ col: pr.chance(0.6) ? PETALS.coral : PETALS.vermilion, disk: '#c25a2c', n: pr.int(12, 18), ratio: pr.range(0.2, 0.26), theta: -pr.range(0.45, 0.8), curve: -pr.range(0.2, 0.6), dome: 0.75, diskR: 0.36, teeth: 1 }),
    cosmos: () => ({ col: pr.pick([PETALS.coral, PETALS.periwinkle, PETALS.cream, PETALS.vermilion]), disk: PETALS.yellow.face, n: 8, ratio: pr.range(0.46, 0.58), theta: pr.range(0.08, 0.3), curve: pr.range(-0.2, 0.15), dome: 0.25, diskR: 0.22, teeth: 2 }),
    michaelmas: () => ({ col: pr.pick([PETALS.periwinkle, PETALS.blue, PETALS.coral]), disk: PETALS.yellow.face, n: pr.int(30, 46), ratio: pr.range(0.09, 0.13), theta: pr.range(0.05, 0.3), curve: pr.range(-0.2, 0.2), dome: 0.2, diskR: 0.3, teeth: 0 }),
  }[style]();
  const eye = style === 'cosmos' && pr.chance(0.5) ? darken(P.col.face, 0.25) : null;

  const headFor = (scale) => {
    const L = pr.range(20, 29) * scale * (style === 'michaelmas' ? 0.82 : 1);
    const golden = style === 'michaelmas';
    return {
      kind: 'petals', tilt: pr.range(0.55, 1.3), scale,
      layers: [{
        petals: petalSet({ count: P.n, golden, jitter: 0.04, rng: pr, phase: pr.range(0, 6.28) }).map((p) => ({ ...p, sL: golden ? pr.range(0.85, 1) : pr.range(0.93, 1), rho: L * P.diskR * 0.85 })),
        L, W: L * P.ratio,
        theta: P.theta, thetaClosed: 1.45,
        curve: P.curve, curveClosed: 0.3,
        shape: { peak: P.teeth ? 0.6 : pr.range(0.4, 0.6), b: P.teeth ? 2.4 : pr.range(1.4, 2.0), a: 0.75, teeth: P.teeth, notch: P.teeth ? 0.08 : 0 },
        colors: { face: P.col.face, back: P.col.back, eye },
        cup: 0.12, lift: 0,
      }],
      disk: { r: L * P.diskR, dome: P.dome, color: P.disk, count: Math.round(30 + 60 * P.diskR * scale) },
      sepals: sepalLayer(pr, stemColor, L * 0.4, 8),
    };
  };
  addHead(plant, pr, main, headFor(1));

  const nBranches = rng.weighted([[0, 2], [1, 3], [2, 2]]);
  for (let i = 0; i < nBranches; i++) {
    const br = rng.fork();
    const s = br.sign() * (i % 2 ? -1 : 1);
    const b = branch(plant, br, main, br.range(0.55, 0.82), s, {
      length: height * br.range(0.2, 0.38), spread: br.range(0.4, 0.75),
      curl: -s * br.range(0.2, 0.7), wobble: 0.012, pull: 0.07,
      baseW: 1.8, tipW: 1.2, color: stemColor, dur: br.range(4, 6),
    });
    addHead(plant, pr, b, headFor(br.range(0.62, 0.82)));
  }
  return finalize(plant);
}

function bell(seed, rng) {
  const plant = basePlant(seed, 'bell', rng);
  const r = rng.fork();
  const height = r.range(165, 250);
  const stemColor = rng.pick(STEMS);
  const main = makeStem(plant, r, {
    length: height, restBase: r.normal() * 0.05,
    curl: r.range(-0.3, 0.3), wobble: 0.008, pull: 0.07,
    baseW: 3.4, tipW: 1.3, color: stemColor, t0: 1.3, dur: r.range(11, 14),
  });
  addCotyledons(plant, rng, main);

  const lr = rng.fork();
  const basal = lr.int(3, 5);
  for (let i = 0; i < basal; i++) {
    const side = i % 2 ? 1 : -1;
    addLeaf(plant, lr, main, 3 + i * 2, side, {
      kind: 'heart', length: lr.range(20, 30), petiole: lr.range(8, 16),
      angle: lr.range(0.95, 1.35) - i * 0.06, droop: lr.range(0.2, 0.5),
      back: i > 1, delay: 0.4 + i * 0.5,
    });
  }
  const stemLeaves = lr.int(2, 4);
  for (let i = 0; i < stemLeaves; i++) {
    addLeaf(plant, lr, main, height * (0.18 + 0.2 * i / stemLeaves), i % 2 ? 1 : -1, {
      kind: 'lance', length: lr.range(16, 24) * (1 - i * 0.15), angle: lr.range(0.4, 0.7), droop: 0.3,
    });
  }

  const pr = rng.fork();
  const palette = pr.weighted([[PETALS.blue, 3], [PETALS.periwinkle, 3], [PETALS.cream, 1.5], [PETALS.vermilion, 1], [PETALS.turquoise, 0.7]]);
  const secund = pr.chance(0.35);
  const secundSide = pr.sign();
  const count = pr.int(5, 10);
  const start = pr.range(0.4, 0.55);
  const buds = pr.int(1, 3);
  const bellL = pr.range(17, 23);
  const lobes = pr.chance(0.75) ? 5 : 6;
  const flare = -pr.range(0.7, 1.25);
  for (let i = 0; i < count; i++) {
    const q = i / (count - 1);
    const side = secund ? secundSide : (i % 2 ? 1 : -1);
    const br = rng.fork();
    const ped = branch(plant, br, main, start + (0.97 - start) * q, side, {
      length: br.range(9, 16) * (1 - 0.35 * q), spread: br.range(0.9, 1.3),
      curl: side * br.range(1.4, 2.1), wobble: 0.004, pull: 0,
      baseW: 1.2, tipW: 0.9, color: stemColor, dur: 1.6, delay: 0.1, segments: 6,
    });
    const L = bellL * (1 - 0.35 * q);
    const isBud = i >= count - buds;
    addHead(plant, pr, ped, {
      kind: 'petals', tilt: pr.range(-0.15, 0.35), scale: 1,
      layers: [{
        petals: petalSet({ count: lobes, phase: pr.range(0, 6.28) }).map((p) => ({ ...p, sL: 1, rho: L * 0.12 })),
        L, W: L * pr.range(0.74, 0.88),
        theta: pr.range(1.28, 1.42), thetaClosed: 1.52,
        curve: flare, curveClosed: 0.1,
        shape: { peak: 0.62, b: pr.range(1.2, 1.5), a: 0.6 },
        colors: { face: darken(palette.face, palette === PETALS.cream ? 0.08 : 0.2), back: palette.face, eye: null },
        cup: 0.22, lift: 0,
      }],
      sepals: sepalLayer(pr, stemColor, L * 0.4),
      overlap: 0, budDur: 2.2, openDur: pr.range(2.5, 3.5),
      maxOpen: isBud ? (i === count - 1 ? 0 : 0.25) : 1,
    });
  }
  return finalize(plant);
}

function wild(seed, rng) {
  const plant = basePlant(seed, 'wild', rng);
  const r = rng.fork();
  const height = r.range(110, 190);
  const stemColor = rng.pick(STEMS);
  const style = rng.weighted([['buttercup', 3], ['flax', 3], ['star', 2], ['umbel', 3]]);
  const pr = rng.fork();
  const col = {
    buttercup: () => pr.chance(0.8) ? PETALS.yellow : PETALS.butter,
    flax: () => pr.chance(0.7) ? PETALS.blue : PETALS.periwinkle,
    star: () => pr.pick([PETALS.cream, PETALS.vermilion, PETALS.coral]),
    umbel: () => pr.pick([PETALS.cream, PETALS.cream, PETALS.butter, PETALS.coral]),
  }[style]();

  const main = makeStem(plant, r, {
    length: height, restBase: r.normal() * 0.08,
    curl: r.range(-0.6, 0.6), wobble: 0.014, pull: 0.05,
    baseW: 2.6, tipW: 1.2, color: stemColor, t0: 1.1, dur: r.range(7, 10),
  });
  addCotyledons(plant, rng, main);

  const lr = rng.fork();
  const leafKind = style === 'umbel' ? 'lobed' : lr.pick(['linear', 'lance', 'lobed']);

  const flowerFor = (stem, scale) => {
    if (style === 'umbel') {
      const rays = pr.int(7, 13);
      return addHead(plant, pr, stem, {
        kind: 'umbel', tilt: pr.range(0.1, 0.6), scale,
        umbel: {
          rays: Array.from({ length: rays }, (_, k) => ({ phi: (k / rays) * 6.283 + pr.normal() * 0.1, len: pr.range(0.8, 1) })),
          len: pr.range(14, 20) * scale, spread: pr.range(0.9, 1.25),
          florets: pr.int(5, 8), floretR: pr.range(1.4, 2.0) * scale,
          colors: col, eye: col.eye,
        },
        overlap: 0.2, budDur: 1.6, openDur: 3,
      });
    }
    const L = { buttercup: pr.range(9, 12.5), flax: pr.range(10, 14), star: pr.range(10, 14) }[style] * scale;
    const n = style === 'star' ? 6 : 5;
    return addHead(plant, pr, stem, {
      kind: 'petals', tilt: pr.range(0.3, 1.35), scale,
      layers: [{
        petals: petalSet({ count: n, phase: pr.range(0, 6.28), jitter: 0.05, rng: pr }).map((p) => ({ ...p, sL: pr.range(0.92, 1), rho: L * 0.12 })),
        L, W: L * (style === 'star' ? 0.34 : style === 'flax' ? 0.72 : 0.85),
        theta: style === 'buttercup' ? pr.range(0.4, 0.7) : pr.range(0.05, 0.3),
        thetaClosed: 1.45,
        curve: style === 'buttercup' ? 0.35 : pr.range(-0.3, 0.1), curveClosed: 0.2,
        shape: style === 'star' ? { peak: 0.38, b: 1.05, a: 0.8 } : { peak: 0.62, b: 2.3, a: 0.6 },
        colors: { face: col.face, back: col.back, eye: style === 'flax' ? col.eye : null },
        cup: style === 'buttercup' ? 0.35 : 0.1, lift: 0,
      }],
      disk: { r: L * 0.2, dome: 0.4, color: style === 'flax' ? PETALS.cream.face : PETALS.yellow.eye, count: 9 },
      sepals: sepalLayer(pr, stemColor, L * 0.5),
      overlap: 0.2, budDur: pr.range(1.6, 2.4), openDur: pr.range(2.5, 3.5),
    });
  };

  const maxDepth = rng.weighted([[1, 2], [2, 3], [3, 1.5]]);
  const grow = (stem, depth) => {
    const br = rng.fork();
    if (depth < maxDepth) {
      const forks = br.int(2, 3);
      let side = br.sign();
      for (let i = 0; i < forks; i++) {
        const f = br.range(0.5, 0.88);
        const child = branch(plant, br, stem, f, side, {
          length: stem.length * br.range(0.38, 0.62), spread: br.range(0.35, 0.8),
          curl: -side * br.range(0.0, 0.5), wobble: 0.014, pull: 0.06,
          baseW: Math.max(1.1, stem.baseW * 0.62), tipW: 1, color: stemColor,
          dur: stem.dur * 0.55, delay: 0.3,
        });
        if (br.chance(0.6)) {
          addLeaf(plant, lr, stem, stem.length * f * br.range(0.7, 0.95), -side, {
            kind: leafKind, length: br.range(12, 20) * (1 - depth * 0.25), angle: br.range(0.5, 0.9),
          });
        }
        grow(child, depth + 1);
        side = -side;
      }
    }
    flowerFor(stem, Math.max(0.65, 1 - depth * 0.12));
  };
  // basal leaves
  const basal = lr.int(2, 4);
  for (let i = 0; i < basal; i++) {
    addLeaf(plant, lr, main, 2 + i * 3, i % 2 ? 1 : -1, {
      kind: leafKind, length: lr.range(20, 32), angle: lr.range(0.7, 1.2), droop: lr.range(0.3, 0.8), petiole: lr.range(0, 6),
      delay: 0.5 + i * 0.4,
    });
  }
  grow(main, 0);
  return finalize(plant);
}

const GENERATORS = { rose, aster, bell, wild };

export function generatePlant(seed, family) {
  const rng = new Rng(seed);
  const fam = FAMILIES.includes(family) ? family : FAMILIES[Math.floor(rng.float() * FAMILIES.length)];
  return GENERATORS[fam](seed >>> 0, new Rng((seed ^ 0x9e3779b9) >>> 0));
}

// Pick a family deterministically from the seed (used for "plant something").
export function familyForSeed(seed) {
  return FAMILIES[new Rng(seed).int(0, FAMILIES.length - 1)];
}
