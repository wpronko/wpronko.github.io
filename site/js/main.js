// Entry point, bundled to js/dist/site.js by tools/build.mjs.
//
// The page loads a plain (non-module) script so it also works when
// index.html is opened straight from disk: browsers refuse ES modules,
// workers and fetch() on file:// pages.
//
// The garden is part of the first screen, so it starts right away; chess and
// the Fourier playground start when they get close to view. If one of them
// fails, the rest of the page is unaffected.

import { mountGarden } from './garden/garden.js';
import { mountChess } from './chess/chess-app.js';
import { mountPlayground } from './fourier/playground.js';

// Where this script lives; the puzzle set sits next to it.
const here = (document.currentScript && document.currentScript.src) || location.href;
const asset = (name) => new URL(name, here).href;

const wide = () => matchMedia('(min-width: 861px)').matches;

function start(name, fn) {
  try { fn(); } catch (err) { console.error(`[${name}]`, err); }
}

function whenNear(el, fn) {
  if (!el) return;
  if (!('IntersectionObserver' in window)) { fn(); return; }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); }
  }, { rootMargin: '700px 0px' });
  io.observe(el);
}

const garden = document.querySelector('[data-garden]');
if (garden) {
  start('garden', () => {
    // plants live in the right part of the content column (a little past it
    // on wide screens); on small screens they use the whole width
    const front = garden.closest('.front');
    const plot = (w) => {
      const r = front.getBoundingClientRect(), cs = getComputedStyle(front);
      const left = r.left + parseFloat(cs.paddingLeft), right = r.right - parseFloat(cs.paddingRight);
      if (!wide()) return [Math.max(0.02, (left - 6) / w), Math.min(0.98, (right + 6) / w)];
      return [(left + (right - left) * 0.47) / w, Math.min(0.985, (right + 30) / w)];
    };
    mountGarden(garden, { soil: '#bfe6d2', plot });
  });
}

const chessEl = document.querySelector('[data-chess]');
whenNear(chessEl, () => start('chess', () => {
  try {
    mountChess(chessEl, { puzzlesUrl: asset('puzzles.js') });
  } catch (err) {
    chessEl.innerHTML = '<p class="game-nojs">The chess board failed to load. Sorry about that; the rest of the page still works.</p>';
    throw err;
  }
}));

const fourierEl = document.querySelector('[data-fourier]');
whenNear(fourierEl, () => start('fourier', () => mountPlayground(fourierEl)));
