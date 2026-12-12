// Discrete Fourier series of a closed planar path, treated as complex
// samples z_n = x_n + i·y_n.
//
//   c_k = (1/N) Σ_n z_n · e^(-2πi·k·n/N),   k = -N/2 … N/2-1
//   z(t) = Σ_k c_k · e^(2πi·k·t),           t ∈ [0, 1)
//
// Each term is a circle of radius |c_k| turning k times per period; chaining
// them tip to tail draws z(t).

// Resample a polyline (treated as closed) to n points equally spaced by arc length.
export function resample(points, n) {
  const pts = points.slice();
  if (pts.length < 2) return [];
  const first = pts[0], last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) pts.push(first);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  if (total === 0) return [];
  const out = [];
  let j = 1;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * total;
    while (j < cum.length - 1 && cum[j] < s) j++;
    const seg = cum[j] - cum[j - 1] || 1;
    const t = (s - cum[j - 1]) / seg;
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t]);
  }
  return out;
}

// Direct O(N²) DFT. N is a few hundred, so this takes well under a millisecond
// or two, and it keeps the code obviously correct.
export function dft(samples) {
  const N = samples.length;
  const out = [];
  for (let k = -Math.floor(N / 2); k < Math.ceil(N / 2); k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const a = (-2 * Math.PI * k * n) / N;
      const c = Math.cos(a), s = Math.sin(a);
      const [x, y] = samples[n];
      re += x * c - y * s;
      im += x * s + y * c;
    }
    re /= N; im /= N;
    out.push({ k, re, im, amp: Math.hypot(re, im), phase: Math.atan2(im, re) });
  }
  return out;
}

// Terms sorted for drawing: the constant (k = 0) first, then by amplitude.
export function byAmplitude(terms) {
  return terms.slice().sort((a, b) => (a.k === 0 ? -1 : b.k === 0 ? 1 : b.amp - a.amp));
}

export function evaluate(terms, t, count = terms.length) {
  let x = 0, y = 0;
  for (let i = 0; i < count; i++) {
    const c = terms[i];
    const a = 2 * Math.PI * c.k * t + c.phase;
    x += c.amp * Math.cos(a);
    y += c.amp * Math.sin(a);
  }
  return [x, y];
}

// Share of the signal's energy captured by the first `count` terms
// (Parseval: Σ|c_k|² equals the mean of |z_n|²).
export function energyShare(sorted, count) {
  let total = 0, kept = 0;
  sorted.forEach((c, i) => {
    if (c.k === 0) return; // ignore the centre offset
    const e = c.amp * c.amp;
    total += e;
    if (i < count) kept += e;
  });
  return total ? kept / total : 1;
}
