// Original piece set for this site ("toy box, printed").
// Chunky stacked-block pieces in the site palette, with fills printed
// slightly off-register from the key line, like the garden drawings.
//
// Sides differ by more than colour: light pieces stand on a rounded teal
// plinth, dark pieces on a square-cornered blue trapezoid.
//
// pieceSVG(type, color) -> standalone <svg> string, viewBox 0 0 100 100.
// type: 'p' 'n' 'b' 'r' 'q' 'k', color: 'w' | 'b'

const INK = '#292d35', CREAM = '#fffdf4', BLUE = '#335dff', RED = '#ff6047', YEL = '#ffd445', TEAL = '#27b5a0';

const OFF = 'translate(2.2 1.6)';

// Each part: [svg element name, attributes, fill role]
// roles: body, acc, acc2, ink, eye
function parts(type, side) {
  const plinth = side === 'w'
    ? ['rect', { x: 17, y: 79, width: 66, height: 13, rx: 6.5 }, 'acc2']
    : ['path', { d: 'M14 92 L21 79 H79 L86 92 Z' }, 'acc2'];
  const P = {
    p: [
      ['path', { d: 'M38 81 L41 57 H59 L62 81 Z' }, 'body'],
      ['circle', { cx: 50, cy: 43, r: 17 }, 'acc'],
      ['circle', { cx: 44, cy: 37, r: 4.2 }, 'shine'],
    ],
    r: [
      ['path', { d: 'M26 81 L29 43 H71 L74 81 Z' }, 'body'],
      ['path', { d: 'M22 45 V20 H35 V29 H43.5 V20 H56.5 V29 H65 V20 H78 V45 Z' }, 'acc'],
      ['rect', { x: 43, y: 53, width: 14, height: 18, rx: 7 }, 'ink'],
    ],
    b: [
      ['path', { d: 'M50 12 C 68 28, 72 56, 65 81 H35 C 28 56, 32 28, 50 12 Z' }, 'body'],
      ['path', { d: 'M31.5 55 L62 33 L65 39.5 L33 62 Z' }, 'acc'],
      ['circle', { cx: 50, cy: 10, r: 6.5 }, 'acc'],
    ],
    n: [
      ['path', { d: 'M70 81 H28 L33 63 L19 59 L15 46 L36 26 L40 11 L51 20 C 70 22, 81 44, 76 81 Z' }, 'body'],
      ['path', { d: 'M51 20 L58 15 L61 24 L67 23 L69 32 L75 34 L76 45 L70 44 L66 30 L54 27 Z' }, 'acc'],
      ['circle', { cx: 37, cy: 38, r: 4.2 }, 'eye'],
      ['rect', { x: 19, y: 49, width: 8, height: 5 }, 'acc'],
    ],
    q: [
      ['path', { d: 'M27 81 L35 40 H65 L73 81 Z' }, 'body'],
      ['rect', { x: 27, y: 32, width: 46, height: 10 }, 'acc2'],
      ...[25, 37.5, 50, 62.5, 75].map((x, i) => ['circle', { cx: x, cy: i % 2 ? 19 : 24, r: 6.6 }, 'acc']),
      ['rect', { x: 37, y: 57, width: 26, height: 7 }, 'acc'],
    ],
    k: [
      ['path', { d: 'M32 81 L36 34 H64 L68 81 Z' }, 'body'],
      ['rect', { x: 29, y: 28, width: 42, height: 10 }, 'acc2'],
      ['path', { d: 'M44 3 H56 V10 H64 V21 H56 V29 H44 V21 H36 V10 H44 Z' }, 'acc'],
      ['rect', { x: 38, y: 54, width: 24, height: 7 }, 'acc'],
    ],
  };
  return [...P[type], plinth];
}

function attrs(o) {
  return Object.entries(o).map(([k, v]) => `${k}="${v}"`).join(' ');
}

export function pieceInner(type, side) {
  const fills = side === 'w'
    ? { body: CREAM, acc: YEL, acc2: TEAL, ink: INK, eye: INK, shine: '#fff8d6' }
    : { body: INK, acc: RED, acc2: BLUE, ink: CREAM, eye: CREAM, shine: '#ff9c86' };
  let fill = '', line = '';
  for (const [el, a, role] of parts(type, side)) {
    const at = attrs(a);
    if (role === 'eye' || role === 'shine') { line += `<${el} ${at} fill="${fills[role]}"/>`; continue; }
    fill += `<${el} ${at} fill="${fills[role]}"/>`;
    line += `<${el} ${at} fill="none" stroke="${INK}" stroke-width="3.8" stroke-linejoin="round"/>`;
  }
  // dark pieces: the body outline sits on graphite, so give it a cream rim
  return `<g transform="${OFF}">${fill}</g>${line}`;
}

export function pieceSVG(type, side) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${pieceInner(type, side)}</svg>`;
}

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
