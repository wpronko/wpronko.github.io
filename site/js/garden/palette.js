// Botanical colours, all derived from the site palette:
// cream #FFFDF4, graphite #292D35, blue #335DFF, vermilion #FF6047,
// yellow #FFD445, turquoise #27B5A0.

export const INK = '#292d35';
export const CREAM = '#fffdf4';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

export function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return toHex(A.map((v, i) => v + (B[i] - v) * t));
}
export const darken = (c, t) => mix(c, INK, t);
export const lighten = (c, t) => mix(c, '#ffffff', t);

// face = upper (inner) surface, back = outer surface, eye = blotch at the petal base
export const PETALS = {
  vermilion: { face: '#ff6047', back: '#ff9a84', eye: '#c93a25' },
  coral:     { face: '#ff8f7d', back: '#ffc0b2', eye: '#e9472f' },
  yellow:    { face: '#ffd445', back: '#ffe78f', eye: '#f08a1c' },
  butter:    { face: '#ffe27a', back: '#fff0b8', eye: '#e8a91c' },
  blue:      { face: '#335dff', back: '#7a93ff', eye: '#1b36b8' },
  periwinkle:{ face: '#8fa3ff', back: '#c2cdff', eye: '#335dff' },
  cream:     { face: '#fffdf4', back: '#f1ead2', eye: '#ffd445' },
  turquoise: { face: '#27b5a0', back: '#7fd6c8', eye: '#15776a' },
  graphite:  { face: '#3d424c', back: '#5b616d', eye: '#292d35' },
};

export const LEAVES = ['#27b5a0', '#1f9a87', '#45b98a', '#7cbf5c', '#2e8f74'];
export const STEMS = ['#2a9a86', '#3a9f6f', '#4f9e5a'];
