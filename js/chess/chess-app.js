// The chess game box: puzzles from the Lichess puzzle database.
import { Chess, validateFen } from '../../vendor/chess.js';
import { Board } from './board.js';
import { uci, toMove, findMates, parse, isMate, judge, themeNames } from './puzzle.js';

// Each choice is a set of Lichess theme tags; a puzzle matches if it has any.
const KINDS = {
  tactics: [
    ['', 'anything'],
    ['sacrifice', 'sacrifices'],
    ['fork', 'forks'],
    ['discoveredAttack doubleCheck', 'discoveries'],
    ['pin skewer xRayAttack', 'pins, skewers, x-rays'],
    ['deflection attraction interference clearance capturingDefender', 'deflection and decoys'],
    ['quietMove zugzwang', 'quiet moves'],
    ['promotion underPromotion enPassant', 'pawn tricks'],
  ],
  mates: [
    ['', 'anything'],
    ['mateIn1', 'mate in one'],
    ['mateIn2', 'mate in two'],
    ['mateIn3 mateIn4', 'mate in three or four'],
    ['smotheredMate', 'smothered'],
    ['backRankMate', 'back rank'],
    ['arabianMate anastasiaMate bodenMate dovetailMate hookMate doubleBishopMate vukovicMate killBoxMate', 'named patterns'],
    ['sacrifice', 'with a sacrifice'],
  ],
};
const PIECES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIDE = { w: 'White', b: 'Black' };
const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five'];
const LEAD_MS = 650, REPLY_MS = 420, TAKEBACK_MS = 900;
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The puzzle set is a plain script that assigns a global, so it also loads
// when the page is opened straight from disk (file://), where fetch() is not
// allowed.
let setPromise = null;
function loadSet(url) {
  if (globalThis.__PUZZLES__) return Promise.resolve(globalThis.__PUZZLES__);
  return (setPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => (globalThis.__PUZZLES__ ? resolve(globalThis.__PUZZLES__) : reject(new Error('puzzle set empty')));
    s.onerror = () => { setPromise = null; reject(new Error('puzzle set failed to load')); };
    document.head.append(s);
  }));
}

const options = (list) => list.map(([v, label]) => `<option value="${v}">${label}</option>`).join('');

const TEMPLATE = `
<div class="game-bar">
  <div class="tabs" role="tablist" aria-label="Puzzle type">
    <button type="button" role="tab" id="chess-tab-tactics" aria-controls="chess-panel" data-mode="tactics" aria-selected="true">Tactics</button>
    <button type="button" role="tab" id="chess-tab-mates" aria-controls="chess-panel" data-mode="mates" aria-selected="false" tabindex="-1">Mates</button>
  </div>
  <button type="button" class="game-flip" data-a="flip" aria-label="Flip the board">flip</button>
</div>
<div class="game-main" role="tabpanel" id="chess-panel" aria-labelledby="chess-tab-tactics">
  <div class="board-wrap"><div class="board-el"></div></div>
  <div class="game-side">
    <p class="game-prompt"><span class="turn" aria-hidden="true"></span><span data-prompt>Setting up…</span></p>
    <label class="odd-pick">Kind
      <select data-kind>${options(KINDS.tactics)}</select>
    </label>
    <p class="game-feedback" aria-live="polite" data-feedback></p>
    <div class="game-actions">
      <button type="button" data-a="hint">Hint</button>
      <button type="button" data-a="solve">Show the solution</button>
      <button type="button" data-a="reset">Retry</button>
      <button type="button" data-a="next" class="go">Next puzzle</button>
    </div>
    <ol class="game-moves" aria-label="Moves played"></ol>
    <p class="game-source" data-source></p>
    <details class="game-setup">
      <summary>Set up your own position</summary>
      <form data-fen-form>
        <label for="fen-input">FEN</label>
        <input id="fen-input" name="fen" spellcheck="false" autocomplete="off" placeholder="8/8/8/8/8/8/8/8 w - - 0 1">
        <button type="submit">Load</button>
      </form>
      <p class="game-error" data-fen-error role="alert"></p>
    </details>
  </div>
</div>`;

export class ChessApp {
  constructor(root, opts = {}) {
    this.root = root;
    this.opts = opts;
    root.innerHTML = TEMPLATE;
    root.classList.add('game');
    this.$ = (s) => root.querySelector(s);
    this.mode = 'tactics';
    this.chess = new Chess();
    this.p = null;        // current puzzle, or null for free play
    this.ply = 0;         // index in p.moves of the next move
    this.solved = false;
    this.locked = true;
    this.recent = [];
    this.timers = new Set();
    this.board = new Board(this.$('.board-el'), {
      legal: (sq) => (this.locked ? [] : this.chess.moves({ square: sq, verbose: true })),
      onMove: (m) => this.onMove(m),
      canMove: (c) => !this.locked && c === this.chess.turn(),
    });
    this.bind();
    this.render();
    this.next();
  }

  // Timers belong to one puzzle: clear() drops them all when it changes.
  later(fn, ms) {
    const t = setTimeout(() => { this.timers.delete(t); fn(); }, reduced() ? Math.min(ms, 150) : ms);
    this.timers.add(t);
  }
  clear() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.board.cancel();
  }

  async next() {
    this.clear();
    this.locked = true;
    const token = (this._token = Symbol());
    let set;
    try { set = await loadSet(this.opts.puzzlesUrl); } catch {
      this.say('The puzzles didn’t load. Try again?', 'bad');
      this.$('[data-a="next"]').disabled = false;
      return;
    }
    if (token !== this._token) return;
    const tags = this.$('[data-kind]').value.split(' ').filter(Boolean);
    const pool = set.puzzles.map(parse).filter((p) => isMate(p) === (this.mode === 'mates') && (!tags.length || tags.some((t) => p.themes.includes(t))));
    const fresh = pool.filter((p) => !this.recent.includes(p.id));
    const list = fresh.length ? fresh : pool;
    if (!list.length) { this.say('No puzzles of that kind.'); this.render(); return; }
    this.load(list[Math.floor(Math.random() * list.length)]);
  }

  load(p) {
    this.clear();
    this.p = p;
    this.ply = 0;
    this.solved = false;
    this.locked = true;
    this.recent = [p.id, ...this.recent].slice(0, 60);
    try { this.chess = new Chess(p.fen); } catch { this.next(); return; }
    this.solver = this.chess.turn() === 'w' ? 'b' : 'w'; // the opponent moves first
    this.board.setOrientation(this.solver);
    const n = p.themes.find((t) => /^mateIn\d$/.test(t))?.slice(-1);
    this.prompt(`${SIDE[this.solver]} to play. ${n ? `Mate in ${NUMBERS[n]}.` : 'Find the best move.'}`, this.solver);
    this.say('');
    this.source();
    this.render();
    // the opponent's last move, then it's your turn
    this.later(() => this.reply(0), LEAD_MS);
  }

  // Play the opponent's move p.moves[i]; the solver is up next.
  reply(i) {
    const move = this.chess.move(toMove(this.p.moves[i]));
    this.ply = i + 1;
    this.locked = false;
    this.render({ from: move.from, to: move.to });
  }

  // ---------------------------------------------------------- moves

  onMove(m) {
    let move;
    try { move = this.chess.move(m); } catch { this.render(); return; }
    const anim = { from: move.from, to: move.to };
    if (!this.p || this.solved) { this.render(anim); this.sayResult(); return; }
    const verdict = judge(this.chess, this.p, this.ply, move);
    if (verdict === 'solved') { this.finish(move.san); this.render(anim); return; }
    if (verdict === 'continue') {
      this.say(`${move.san}. Good. Keep going.`, 'good');
      this.locked = true;
      this.render(anim);
      this.later(() => this.reply(this.ply + 1), REPLY_MS);
      return;
    }
    this.say(this.chess.inCheck() && isMate(this.p) ? `${move.san} is check, but not the way through.` : `${move.san} isn’t it. Try again.`, 'bad');
    this.locked = true;
    this.render(anim, { wrong: move.to });
    this.later(() => {
      this.chess.undo();
      this.locked = false;
      this.render({ from: move.to, to: move.from });
    }, TAKEBACK_MS);
  }

  finish(san, shown = false) {
    this.solved = true;
    this.locked = false;
    const end = this.chess.isCheckmate() ? 'Checkmate.' : 'That’s the puzzle.';
    this.say(shown ? `The solution: ${san}` : `${san}. ${end} Solved. Keep moving both sides, or take the next one.`, shown ? '' : 'good');
    this.source();
  }

  sayResult() {
    const c = this.chess;
    if (c.isCheckmate()) this.say('Checkmate.', 'good');
    else if (c.isStalemate()) this.say('Stalemate.');
    else if (c.isInsufficientMaterial()) this.say('Draw: not enough material to mate.');
    else if (c.isThreefoldRepetition()) this.say('Draw by repetition.');
    else if (c.isDraw()) this.say('Draw by the fifty-move rule.');
    else if (c.inCheck()) this.say('Check.');
    else this.say('');
  }

  hint() {
    if (!this.p || this.solved || this.locked) return;
    const from = this.p.moves[this.ply].slice(0, 2);
    this.say(`Look at the ${PIECES[this.chess.get(from).type]} on ${from}.`);
    this.render(null, { hint: from });
  }

  // Play the rest of the solution, both sides, a move at a time.
  solve() {
    if (!this.p || this.solved || this.locked) return;
    this.clear();
    this.locked = true;
    const sans = [];
    const step = () => {
      const move = this.chess.move(toMove(this.p.moves[this.ply]));
      sans.push(move.san);
      this.ply++;
      if (this.ply < this.p.moves.length) this.later(step, 560);
      else this.finish(sans.join(' '), true);
      this.render({ from: move.from, to: move.to });
    };
    step();
  }

  // Back to your first move: the starting position plus the opponent's move.
  reset() {
    if (!this.p) {
      if (this.start) { this.chess.load(this.start); this.say(''); this.render(); }
      return;
    }
    this.clear();
    this.chess = new Chess(this.p.fen);
    if (!this.p.own) this.chess.move(toMove(this.p.moves[0]));
    this.ply = this.p.own ? 0 : 1;
    this.solved = false;
    this.locked = false;
    this.say('');
    this.source();
    this.render();
  }

  loadFen(fen) {
    const err = this.$('[data-fen-error]');
    const v = validateFen(fen.trim());
    if (!v.ok) { err.textContent = v.error; return; }
    let chess;
    try { chess = new Chess(fen.trim()); } catch (e) { err.textContent = e.message; return; }
    err.textContent = '';
    this._token = Symbol(); // a puzzle still loading must not replace this
    this.clear();
    const mates = findMates(chess);
    this.chess = chess;
    this.start = chess.fen();
    this.solved = !mates.length;
    this.locked = false;
    this.ply = 0;
    // a position with a mate in one becomes a one-move puzzle (any mate counts)
    this.p = mates.length ? { own: true, fen: this.start, moves: [uci(mates[0])], themes: ['mate', 'mateIn1'] } : null;
    this.board.setOrientation(chess.turn());
    this.prompt(`${SIDE[chess.turn()]} to play. ${mates.length ? 'Mate in one.' : 'No mate in one here; move freely.'}`, chess.turn());
    this.say('');
    this.$('[data-source]').textContent = 'Your position.';
    this.render();
  }

  // ---------------------------------------------------------- view

  source() {
    const p = this.p, el = this.$('[data-source]');
    if (!p || p.own) return;
    const done = this.solved;
    // themes and the game give the answer away, so they wait until it's solved
    el.innerHTML = `<a href="https://lichess.org/training/${p.id}">Lichess puzzle ${p.id}</a>, rated ${p.rating}.`
      + (done ? ` From <a href="https://lichess.org/${p.game}">this game</a>.<span class="game-themes">${themeNames(p).join(' · ')}</span>` : '');
  }

  render(anim = null, extra = {}) {
    const c = this.chess;
    const hist = c.history({ verbose: true });
    const last = hist.at(-1);
    let check = null;
    if (c.inCheck()) {
      for (const row of c.board()) for (const s of row) if (s && s.type === 'k' && s.color === c.turn()) check = s.square;
    }
    this.board.set(c.board(), { last: last ? [last.from, last.to] : null, check, ...extra }, anim);
    this.root.dataset.fen = c.fen();
    this.root.dataset.solved = String(!!this.solved);
    this.root.dataset.ply = String(this.ply);
    this.root.dataset.puzzle = this.p?.id ?? '';
    // move list, numbered from the puzzle's starting position
    const ol = this.$('.game-moves');
    const startFen = this.p?.fen ?? this.start ?? c.fen();
    let no = Number(startFen.split(' ')[5] || 1);
    let i = 0;
    ol.innerHTML = '';
    if (startFen.split(' ')[1] === 'b' && hist.length) { ol.insertAdjacentHTML('beforeend', `<li><span>${no}…</span> ${hist[0].san}</li>`); i = 1; no++; }
    for (; i < hist.length; i += 2, no++) {
      ol.insertAdjacentHTML('beforeend', `<li><span>${no}.</span> ${hist[i].san}${hist[i + 1] ? ' ' + hist[i + 1].san : ''}</li>`);
    }
    const open = this.p && !this.solved && !this.locked;
    this.$('[data-a="hint"]').disabled = !open;
    this.$('[data-a="solve"]').disabled = !open;
    this.$('[data-a="reset"]').disabled = this.p ? this.p.own ? !hist.length : hist.length <= 1 : !hist.length;
    this.$('[data-a="next"]').disabled = false;
    this.root.classList.toggle('is-busy', !this.p && this.locked);
  }

  prompt(t, side) {
    this.$('[data-prompt]').textContent = t;
    this.$('.turn').className = 'turn ' + side;
  }
  say(t, tone = '') { const f = this.$('[data-feedback]'); f.textContent = t; f.dataset.tone = tone; }

  bind() {
    this.root.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-mode]');
      if (tab && tab.dataset.mode !== this.mode) {
        this.mode = tab.dataset.mode;
        for (const t of this.root.querySelectorAll('[data-mode]')) {
          t.setAttribute('aria-selected', String(t === tab));
          t.tabIndex = t === tab ? 0 : -1;
        }
        this.$('.game-main').setAttribute('aria-labelledby', tab.id);
        this.$('[data-kind]').innerHTML = options(KINDS[this.mode]);
        this.next();
        return;
      }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'flip') this.board.flip();
      if (a === 'hint') this.hint();
      if (a === 'solve') this.solve();
      if (a === 'reset') this.reset();
      if (a === 'next') this.next();
    });
    this.$('[data-kind]').addEventListener('change', () => this.next());
    this.$('[data-fen-form]').addEventListener('submit', (e) => {
      e.preventDefault();
      this.loadFen(new FormData(e.target).get('fen') || '');
    });
    this.root.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const tabs = [...this.root.querySelectorAll('[data-mode]')];
      const i = tabs.indexOf(document.activeElement);
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      n.focus(); n.click();
    });
  }
}

export function mountChess(root, opts) { return new ChessApp(root, opts); }
