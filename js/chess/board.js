// Interactive board view. Rules live elsewhere (chess.js); the board only
// asks `legal(from)` for moves and reports `onMove({from, to, promotion})`.
//
// Interaction: click a piece then a target, or drag it. Keyboard: arrow keys
// move between squares, Enter/Space selects and moves, Escape cancels.

import { pieceSVG, PIECE_NAMES } from './pieces.js';

const FILES = 'abcdefgh';
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const pieceUrl = new Map();
function urlFor(type, color) {
  const k = color + type;
  if (!pieceUrl.has(k)) pieceUrl.set(k, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pieceSVG(type, color)));
  return pieceUrl.get(k);
}
const COLOR_NAMES = { w: 'white', b: 'black' };

export class Board {
  constructor(el, { legal, onMove, canMove }) {
    this.el = el;
    this.legal = legal;
    this.onMove = onMove;
    this.canMove = canMove ?? (() => true);
    this.orientation = 'w';
    this.position = null; // chess.board() output
    this.selected = null;
    this.focus = 'e2';
    this.marks = {};
    this.squares = new Map();
    this.build();
  }

  build() {
    this.el.classList.add('board');
    this.el.setAttribute('role', 'grid');
    this.el.setAttribute('aria-label', 'Chess board');
    this.el.innerHTML = '';
    for (let i = 0; i < 64; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sq';
      b.setAttribute('role', 'gridcell');
      b.tabIndex = -1;
      this.el.append(b);
    }
    this.layout();
    this.el.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.el.addEventListener('keydown', (e) => this.key(e));
    this.el.addEventListener('click', (e) => {
      // keyboard-generated clicks (Enter/Space) arrive with detail 0
      if (e.detail === 0) { const sq = e.target.closest('.sq'); if (sq) this.activate(sq.dataset.sq); }
    });
  }

  layout() {
    const btns = [...this.el.children].filter((c) => c.classList.contains('sq'));
    this.squares.clear();
    btns.forEach((b, i) => {
      const r = Math.floor(i / 8), f = i % 8;
      const file = this.orientation === 'w' ? f : 7 - f;
      const rank = this.orientation === 'w' ? 8 - r : r + 1;
      const sq = FILES[file] + rank;
      b.dataset.sq = sq;
      b.classList.toggle('dark', (file + rank) % 2 === 1); // a1 is dark
      b.dataset.file = r === 7 ? FILES[file] : '';
      b.dataset.rank = f === 0 ? String(rank) : '';
      this.squares.set(sq, b);
    });
  }

  flip() {
    this.orientation = this.orientation === 'w' ? 'b' : 'w';
    this.layout();
    this.render();
  }

  setOrientation(c) { if (c !== this.orientation) this.flip(); }

  // Drop a half-made move (selection, open promotion picker) when the
  // position is replaced, so it can't land on the next one.
  cancel() {
    this.selected = null;
    this._promoDone?.(null);
  }

  set(board, marks = {}, anim = null) {
    const before = anim ? this.rectOf(anim.from) : null;
    this.position = board;
    this.marks = marks;
    this.selected = null;
    this.render();
    if (anim && before && !reduced()) this.animate(anim.to, before);
  }

  pieceAt(sq) {
    if (!this.position) return null;
    const f = FILES.indexOf(sq[0]), r = 8 - Number(sq[1]);
    return this.position[r][f];
  }

  render() {
    const targets = new Map();
    if (this.selected) for (const m of this.legal(this.selected)) targets.set(m.to, m);
    for (const [sq, b] of this.squares) {
      const p = this.pieceAt(sq);
      b.innerHTML = p ? `<img src="${urlFor(p.type, p.color)}" alt="" draggable="false">` : '';
      const cls = b.classList;
      cls.toggle('sel', this.selected === sq);
      cls.toggle('target', targets.has(sq));
      cls.toggle('capture', targets.has(sq) && !!p);
      cls.toggle('last', !!this.marks.last?.includes(sq));
      cls.toggle('check', this.marks.check === sq);
      cls.toggle('hint', this.marks.hint === sq);
      cls.toggle('wrong', this.marks.wrong === sq);
      b.tabIndex = sq === this.focus ? 0 : -1;
      let label = sq + (p ? `, ${COLOR_NAMES[p.color]} ${PIECE_NAMES[p.type]}` : '');
      if (targets.has(sq)) label += ', legal move';
      if (this.selected === sq) label += ', selected';
      if (this.marks.check === sq) label += ', in check';
      b.setAttribute('aria-label', label);
    }
  }

  rectOf(sq) {
    const img = this.squares.get(sq)?.querySelector('img');
    return img ? img.getBoundingClientRect() : null;
  }

  animate(to, from) {
    const img = this.squares.get(to)?.querySelector('img');
    if (!img) return;
    const r = img.getBoundingClientRect();
    img.animate([
      { transform: `translate(${from.left - r.left}px, ${from.top - r.top}px)` },
      { transform: 'translate(0, 0)' },
    ], { duration: 170, easing: 'cubic-bezier(.3,.7,.4,1)' });
  }

  // ---------------------------------------------------------- input

  activate(sq) {
    this.focus = sq;
    if (this.selected) {
      if (sq === this.selected) { this.selected = null; this.render(); return; }
      const moves = this.legal(this.selected).filter((m) => m.to === sq);
      if (moves.length) { this.tryMove(this.selected, sq, moves); return; }
    }
    const p = this.pieceAt(sq);
    if (p && this.canMove(p.color) && this.legal(sq).length) this.selected = sq;
    else this.selected = null;
    this.render();
    this.squares.get(sq)?.focus({ preventScroll: true });
  }

  async tryMove(from, to, moves) {
    let promotion;
    if (moves.some((m) => m.promotion)) {
      promotion = await this.askPromotion(to, this.pieceAt(from).color);
      if (!promotion) { this.selected = null; this.render(); return; }
    }
    this.selected = null;
    this.onMove({ from, to, promotion });
  }

  askPromotion(to, color) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'promo';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', 'Promote to');
      const sqEl = this.squares.get(to);
      const col = [...this.squares.values()].indexOf(sqEl) % 8;
      box.style.setProperty('--col', col);
      const top = sqEl.offsetTop < this.el.clientHeight / 2;
      box.classList.toggle('down', top);
      for (const t of ['q', 'n', 'r', 'b']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = `<img src="${urlFor(t, color)}" alt="${PIECE_NAMES[t]}">`;
        b.addEventListener('click', () => done(t));
        box.append(b);
      }
      const cancel = (e) => { if (e.key === 'Escape') done(null); };
      const done = (v) => { box.remove(); document.removeEventListener('keydown', cancel, true); this._promoDone = null; resolve(v); };
      this._promoDone = done;
      document.addEventListener('keydown', cancel, true);
      this.el.append(box);
      box.querySelector('button').focus();
    });
  }

  key(e) {
    const sq = e.target.closest?.('.sq')?.dataset.sq;
    if (!sq) return;
    const dirs = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (dirs[e.key]) {
      e.preventDefault();
      let [df, dr] = dirs[e.key];
      if (this.orientation === 'b') { df = -df; dr = -dr; }
      const f = Math.min(7, Math.max(0, FILES.indexOf(sq[0]) + df));
      const r = Math.min(8, Math.max(1, Number(sq[1]) + dr));
      this.focus = FILES[f] + r;
      this.render();
      this.squares.get(this.focus).focus();
    } else if (e.key === 'Escape') {
      this.selected = null; this.render();
    }
  }

  pointerDown(e) {
    if (e.button !== 0) return;
    const sqEl = e.target.closest('.sq');
    if (!sqEl || this.el.querySelector('.promo')) return;
    const from = sqEl.dataset.sq;
    const p = this.pieceAt(from);
    const startX = e.clientX, startY = e.clientY;
    let ghost = null;
    const canDrag = p && this.canMove(p.color) && this.legal(from).length;
    const move = (ev) => {
      if (!canDrag) return;
      if (!ghost && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) {
        const img = sqEl.querySelector('img');
        if (!img) return;
        this.selected = from;
        this.render();
        ghost = img.cloneNode();
        ghost.className = 'ghost';
        const size = sqEl.getBoundingClientRect().width;
        ghost.style.width = ghost.style.height = size + 'px';
        document.body.append(ghost);
        this.squares.get(from).querySelector('img')?.classList.add('lifted');
      }
      if (ghost) {
        const s = parseFloat(ghost.style.width);
        ghost.style.transform = `translate(${ev.clientX - s / 2}px, ${ev.clientY - s / 2}px)`;
      }
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (ghost) {
        ghost.remove();
        const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.sq');
        const to = target && this.el.contains(target) ? target.dataset.sq : null;
        const moves = to ? this.legal(from).filter((m) => m.to === to) : [];
        if (moves.length) this.tryMove(from, to, moves);
        else { this.selected = null; this.render(); }
        return;
      }
      if (ev.type === 'pointerup') this.activate(from);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }
}
